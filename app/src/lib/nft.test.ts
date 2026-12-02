// Tests offline: construyen transacciones reales con UTxOs simuladas.
// MeshTxBuilder evalúa el script parametrizado localmente, así que si la
// política rechaza la tx, `complete()` falla.

import { MeshWallet, OfflineFetcher, stringToHex, type IFetcher, type UTxO } from "@meshsdk/core";
import { beforeAll, describe, expect, it } from "vitest";
import blueprint from "../plutus.json";
import {
  BURN_REDEEMER,
  MINT_REDEEMER,
  buildBurnTx,
  buildMintTx,
  newBuilder,
  oneshotPolicy,
  pickSeed,
  type Chain,
  type NftParams,
  type WalletLike,
} from "./nft";

const hex = (n: number): string => n.toString(16).padStart(64, "0");
const ada = (n: number): { unit: string; quantity: string }[] => [
  { unit: "lovelace", quantity: String(n * 1_000_000) },
];
// Fetcher offline con todas las UTxOs simuladas; sin evaluator => Mesh evalúa
// el script localmente. Fricción Mesh 1.9: OfflineFetcher no es asignable a
// IFetcher por tipos (propiedad `network` privada), aunque en runtime funciona.
const offline = new OfflineFetcher("preprod");
const chain: Chain = { fetcher: offline as unknown as IFetcher };
const NAME = "MiNFT";

type TestWallet = { address: string; wallet: WalletLike; utxos: UTxO[] };

let address: string;

async function newAddress(): Promise<string> {
  const w = new MeshWallet({
    networkId: 0,
    key: { type: "mnemonic", words: MeshWallet.brew() as string[] },
  });
  await w.init();
  return w.getChangeAddress();
}

function walletWith(utxos: UTxO[], collateral: UTxO[] = []): TestWallet {
  return {
    address,
    utxos,
    wallet: {
      getChangeAddress: async () => address,
      getUtxos: async () => utxos,
      getCollateral: async () => collateral,
    },
  };
}

function utxo(i: number, amount: { unit: string; quantity: string }[], outputIndex = 0): UTxO {
  const u: UTxO = { input: { txHash: hex(i), outputIndex }, output: { address, amount } };
  offline.addUTxOs([u]);
  return u;
}

/** Rechazo del script (no un error de armado): Mesh lo informa al evaluar. */
const SCRIPT_REJECTED = /evaluat|script|validation|redeemer/i;

beforeAll(async () => {
  address = await newAddress();
});

describe("oneshotPolicy", () => {
  const params: NftParams = { seed: { txHash: hex(1), outputIndex: 0 }, tokenName: NAME };

  it("el policyId depende de la semilla y del nombre", () => {
    const base = oneshotPolicy(params).policyId;
    expect(base).toMatch(/^[0-9a-f]{56}$/);
    expect(oneshotPolicy({ ...params, seed: { txHash: hex(1), outputIndex: 1 } }).policyId).not.toBe(base);
    expect(oneshotPolicy({ ...params, seed: { txHash: hex(2), outputIndex: 0 } }).policyId).not.toBe(base);
    expect(oneshotPolicy({ ...params, tokenName: "Otro" }).policyId).not.toBe(base);
    // Distinto del script sin parametrizar que figura en el blueprint.
    expect(base).not.toBe(blueprint.validators[0].hash);
  });

  it("es determinista y arma la unidad policyId + nombre en hex", () => {
    const p = oneshotPolicy(params);
    expect(oneshotPolicy(params).policyId).toBe(p.policyId);
    expect(p.tokenNameHex).toBe("4d694e4654"); // "MiNFT" en UTF-8
    expect(p.unit).toBe(p.policyId + "4d694e4654");
  });

  it("rechaza nombres vacíos o de más de 32 bytes", () => {
    expect(() => oneshotPolicy({ ...params, tokenName: "" })).toThrow(/vacío/);
    expect(() => oneshotPolicy({ ...params, tokenName: "x".repeat(33) })).toThrow(/32 bytes/);
  });
});

describe("pickSeed", () => {
  it("no usa la UTxO de colateral y prefiere una solo-ADA", () => {
    const coll = utxo(10, ada(5));
    const withToken = utxo(11, [...ada(3), { unit: "ab".repeat(28), quantity: "1" }]);
    const plain = utxo(12, ada(50));
    expect(pickSeed([coll, withToken, plain], coll)?.input.txHash).toBe(hex(12));
  });
});

describe("mint", () => {
  it("consume la semilla y acuña 1 unidad (el script aprueba)", async () => {
    const coll = utxo(20, ada(5));
    const w = walletWith([utxo(21, ada(100)), coll], [coll]);
    const r = await buildMintTx(chain, w.wallet, NAME);
    expect(r.tx).toMatch(/^[0-9a-f]+$/);
    expect(r.params.seed).toEqual({ txHash: hex(21), outputIndex: 0 });
    expect(r.policy.policyId).toBe(oneshotPolicy(r.params).policyId);
  });

  it("sin colateral avisa antes de armar la tx", async () => {
    const w = walletWith([utxo(22, ada(3))]);
    await expect(buildMintTx(chain, w.wallet, NAME)).rejects.toThrow(/colateral/);
  });

  // Casos negativos armados a mano: el script debe rechazar la tx.
  const params: NftParams = { seed: { txHash: hex(30), outputIndex: 0 }, tokenName: NAME };
  const coll = (): UTxO => utxo(31, ada(5));
  const funds = (): UTxO => utxo(32, ada(100));

  async function mintWith(opts: {
    inputs: UTxO[];
    quantity: string;
    nameHex?: string;
  }): Promise<string> {
    const p = oneshotPolicy(params);
    let b = newBuilder(chain);
    for (const u of opts.inputs)
      b = b.txIn(u.input.txHash, u.input.outputIndex, u.output.amount, u.output.address);
    const c = coll();
    return b
      .mintPlutusScriptV3()
      .mint(opts.quantity, p.policyId, opts.nameHex ?? p.tokenNameHex)
      .mintingScript(p.code)
      .mintRedeemerValue(MINT_REDEEMER)
      .txInCollateral(c.input.txHash, c.input.outputIndex, c.output.amount, c.output.address)
      .changeAddress(address)
      .complete();
  }

  const seedUtxo = (): UTxO => utxo(30, ada(10));

  it("control: con la semilla y 1 unidad, la tx armada a mano pasa", async () => {
    await expect(mintWith({ inputs: [seedUtxo()], quantity: "1" })).resolves.toMatch(/^[0-9a-f]+$/);
  });

  it("segundo mint de la misma política (semilla ya gastada) es rechazado", async () => {
    await expect(mintWith({ inputs: [funds()], quantity: "1" })).rejects.toThrow(SCRIPT_REJECTED);
  });

  it("acuñar 2 unidades es rechazado", async () => {
    await expect(mintWith({ inputs: [seedUtxo()], quantity: "2" })).rejects.toThrow(SCRIPT_REJECTED);
  });

  it("acuñar otro nombre es rechazado", async () => {
    await expect(
      mintWith({ inputs: [seedUtxo()], quantity: "1", nameHex: stringToHex("Otro") }),
    ).rejects.toThrow(SCRIPT_REJECTED);
  });
});

describe("burn", () => {
  const params: NftParams = { seed: { txHash: hex(40), outputIndex: 0 }, tokenName: NAME };

  it("quema la unidad que tiene la wallet, sin la semilla (el script aprueba)", async () => {
    const p = oneshotPolicy(params);
    const coll = utxo(41, ada(5));
    const holder = utxo(42, [...ada(2), { unit: p.unit, quantity: "1" }]);
    const w = walletWith([holder, utxo(43, ada(20)), coll], [coll]);
    await expect(buildBurnTx(chain, w.wallet, params)).resolves.toMatch(/^[0-9a-f]+$/);
  });

  it("sin el NFT en la wallet avisa antes de armar la tx", async () => {
    const coll = utxo(44, ada(5));
    const w = walletWith([utxo(45, ada(20)), coll], [coll]);
    await expect(buildBurnTx(chain, w.wallet, params)).rejects.toThrow(/no tiene el NFT/);
  });

  it("con el redeemer Burn no se puede acuñar", async () => {
    const p = oneshotPolicy(params);
    const c = utxo(46, ada(5));
    const f = utxo(47, ada(50));
    await expect(
      newBuilder(chain)
        .txIn(f.input.txHash, f.input.outputIndex, f.output.amount, f.output.address)
        .mintPlutusScriptV3()
        .mint("1", p.policyId, p.tokenNameHex)
        .mintingScript(p.code)
        .mintRedeemerValue(BURN_REDEEMER)
        .txInCollateral(c.input.txHash, c.input.outputIndex, c.output.amount, c.output.address)
        .changeAddress(address)
        .complete(),
    ).rejects.toThrow(SCRIPT_REJECTED);
  });
});
