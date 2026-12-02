// Off-chain de la minting policy one-shot (onchain/validators/oneshot.ak).
// Lógica pura: no depende de React ni del navegador, así se puede probar en Node.

import {
  MeshTxBuilder,
  applyParamsToScript,
  mConStr0,
  mConStr1,
  resolveScriptHash,
  stringToHex,
  type IEvaluator,
  type IFetcher,
  type ISubmitter,
  type UTxO,
} from "@meshsdk/core";
import blueprint from "../plutus.json";

export const NETWORK = "preprod" as const;

// ------------------------------------------------------------ Script ------

const validator = blueprint.validators.find((v) => v.title === "oneshot.oneshot.mint");
if (!validator) throw new Error("oneshot.oneshot.mint no está en plutus.json");
const compiledCode: string = validator.compiledCode;

/** Referencia a una UTxO: la "semilla" que la política exige consumir al acuñar. */
export type OutRef = { txHash: string; outputIndex: number };

/** Todo lo necesario para acuñar o quemar: se guarda para poder quemar después. */
export type NftParams = { seed: OutRef; tokenName: string };

export type OneshotPolicy = {
  /** Script parametrizado (CBOR hex), listo para `mintingScript`. */
  code: string;
  policyId: string;
  /** Nombre del activo en hex (así lo espera el ledger). */
  tokenNameHex: string;
  /** `policyId + tokenNameHex`: unidad del NFT en los `amount` de Mesh. */
  unit: string;
};

const MAX_NAME_BYTES = 32;

/**
 * Aplica los parámetros (semilla y nombre) al script compilado. Cada semilla
 * da un policyId distinto: por eso el NFT es único.
 */
export function oneshotPolicy({ seed, tokenName }: NftParams): OneshotPolicy {
  const tokenNameHex = stringToHex(tokenName);
  if (tokenName.length === 0) throw new Error("El nombre del NFT no puede estar vacío");
  if (tokenNameHex.length / 2 > MAX_NAME_BYTES)
    throw new Error(`El nombre del NFT ocupa más de ${MAX_NAME_BYTES} bytes`);
  // OutputReference en Plutus V3: Constr 0 [transaction_id, output_index].
  const code = applyParamsToScript(
    compiledCode,
    [mConStr0([seed.txHash, seed.outputIndex]), tokenNameHex],
    "Mesh",
  );
  const policyId = resolveScriptHash(code, "V3");
  return { code, policyId, tokenNameHex, unit: policyId + tokenNameHex };
}

/** Redeemers: mismo orden de constructores que `Action` en Aiken. */
export const MINT_REDEEMER = mConStr0([]);
export const BURN_REDEEMER = mConStr1([]);

// ------------------------------------------------------------ Wallet ------

/** Subconjunto de CIP-30 que necesitamos: lo cumplen BrowserWallet y MeshWallet. */
export interface WalletLike {
  getChangeAddress(): Promise<string>;
  getUtxos(): Promise<UTxO[]>;
  getCollateral(): Promise<UTxO[]>;
}

export type Chain = {
  fetcher?: IFetcher;
  submitter?: ISubmitter;
  /** Si se omite, Mesh evalúa los scripts localmente. */
  evaluator?: IEvaluator;
};

export const newBuilder = (chain: Chain): MeshTxBuilder =>
  new MeshTxBuilder({
    fetcher: chain.fetcher,
    submitter: chain.submitter,
    evaluator: chain.evaluator,
    network: NETWORK,
  });

// ---------------------------------------------------------- Colateral -----

const MIN_COLLATERAL = 5_000_000n;

const lovelaceOf = (u: UTxO): bigint =>
  BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");

const sameRef = (a: UTxO, b: UTxO): boolean =>
  a.input.txHash === b.input.txHash && a.input.outputIndex === b.input.outputIndex;

/** UTxO apta como colateral: solo ADA y al menos 5 ADA. Elige la más chica. */
export function pickCollateral(utxos: UTxO[]): UTxO | undefined {
  return utxos
    .filter((u) => u.output.amount.every((a) => a.unit === "lovelace"))
    .filter((u) => lovelaceOf(u) >= MIN_COLLATERAL)
    .sort((a, b) => (lovelaceOf(a) < lovelaceOf(b) ? -1 : lovelaceOf(a) > lovelaceOf(b) ? 1 : 0))[0];
}

/**
 * Colateral informado por la wallet (CIP-30) o, si no informa ninguno, una
 * UTxO apta de la propia wallet (Lace a veces devuelve [] tras cambiar de cuenta).
 */
async function resolveCollateral(wallet: WalletLike, utxos: UTxO[]): Promise<UTxO> {
  const fromWallet = await wallet.getCollateral().catch((): UTxO[] => []);
  const c = fromWallet[0] ?? pickCollateral(utxos);
  if (!c) throw new Error("No hay colateral: hace falta una UTxO de al menos 5 tADA sin tokens");
  return c;
}

// --------------------------------------------------------------- Mint -----

/**
 * Elige la semilla: una UTxO de la wallet que no sea la de colateral (si hay
 * otra), preferentemente solo-ADA.
 */
export function pickSeed(utxos: UTxO[], collateral?: UTxO): UTxO | undefined {
  const candidates = utxos.filter((u) => !collateral || !sameRef(u, collateral));
  const pool = candidates.length ? candidates : utxos;
  return pool.find((u) => u.output.amount.every((a) => a.unit === "lovelace")) ?? pool[0];
}

export type MintResult = { tx: string; params: NftParams; policy: OneshotPolicy };

/** Arma (sin firmar) la tx que consume la semilla y acuña 1 unidad del NFT. */
export async function buildMintTx(
  chain: Chain,
  wallet: WalletLike,
  tokenName: string,
): Promise<MintResult> {
  const changeAddress = await wallet.getChangeAddress();
  const utxos = await wallet.getUtxos();
  const collateral = await resolveCollateral(wallet, utxos);
  const seedUtxo = pickSeed(utxos, collateral);
  if (!seedUtxo) throw new Error("La wallet no tiene UTxOs para usar como semilla");

  const params: NftParams = { seed: { ...seedUtxo.input }, tokenName };
  const policy = oneshotPolicy(params);

  const tx = await newBuilder(chain)
    .txIn(
      seedUtxo.input.txHash,
      seedUtxo.input.outputIndex,
      seedUtxo.output.amount,
      seedUtxo.output.address,
    )
    .mintPlutusScriptV3()
    .mint("1", policy.policyId, policy.tokenNameHex)
    .mintingScript(policy.code)
    .mintRedeemerValue(MINT_REDEEMER)
    .txOut(changeAddress, [{ unit: policy.unit, quantity: "1" }])
    .txInCollateral(
      collateral.input.txHash,
      collateral.input.outputIndex,
      collateral.output.amount,
      collateral.output.address,
    )
    .changeAddress(changeAddress)
    .selectUtxosFrom(utxos.filter((u) => !sameRef(u, collateral)))
    .complete();

  return { tx, params, policy };
}

// --------------------------------------------------------------- Burn -----

/** Arma (sin firmar) la tx que quema la unidad del NFT que tiene la wallet. */
export async function buildBurnTx(
  chain: Chain,
  wallet: WalletLike,
  params: NftParams,
): Promise<string> {
  const policy = oneshotPolicy(params);
  const changeAddress = await wallet.getChangeAddress();
  const utxos = await wallet.getUtxos();
  const holder = utxos.find((u) => u.output.amount.some((a) => a.unit === policy.unit));
  if (!holder) throw new Error("Esta wallet no tiene el NFT a quemar");
  const collateral = await resolveCollateral(
    wallet,
    utxos.filter((u) => !sameRef(u, holder)),
  );

  return newBuilder(chain)
    .txIn(
      holder.input.txHash,
      holder.input.outputIndex,
      holder.output.amount,
      holder.output.address,
    )
    .mintPlutusScriptV3()
    .mint("-1", policy.policyId, policy.tokenNameHex)
    .mintingScript(policy.code)
    .mintRedeemerValue(BURN_REDEEMER)
    .txInCollateral(
      collateral.input.txHash,
      collateral.input.outputIndex,
      collateral.output.amount,
      collateral.output.address,
    )
    .changeAddress(changeAddress)
    .selectUtxosFrom(utxos.filter((u) => !sameRef(u, holder) && !sameRef(u, collateral)))
    .complete();
}
