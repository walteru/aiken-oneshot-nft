import { describe, expect, it } from "vitest";
import {
  applyBurnConfirmations,
  burnState,
  loadMinted,
  pendingBurnTxs,
  saveMinted,
  shownBurnTx,
  withBurnAttempt,
  type MintedNft,
} from "./storage";

function memoryStorage(initial?: string): Pick<Storage, "getItem" | "setItem"> {
  let value: string | null = initial ?? null;
  return { getItem: () => value, setItem: (_k: string, v: string) => void (value = v) };
}

const nft: MintedNft = {
  seed: { txHash: "ab".repeat(32), outputIndex: 1 },
  tokenName: "MiNFT",
  policyId: "cd".repeat(28),
  mintTx: "ef".repeat(32),
  burnTxs: [],
};
const T1 = "a1".repeat(32);
const T2 = "a2".repeat(32);

describe("storage", () => {
  it("ida y vuelta de la lista de NFTs acuñados", () => {
    const s = memoryStorage();
    const list = [nft, { ...nft, policyId: "11".repeat(28), burnTxs: [T1], burnConfirmedTx: T1 }];
    saveMinted(list, s);
    expect(loadMinted(s)).toEqual(list);
  });

  it("sin datos, JSON roto o entradas inválidas devuelve solo lo válido", () => {
    expect(loadMinted(memoryStorage())).toEqual([]);
    expect(loadMinted(memoryStorage("{roto"))).toEqual([]);
    expect(loadMinted(memoryStorage(JSON.stringify([{ tokenName: 1 }, nft])))).toEqual([nft]);
    expect(loadMinted(memoryStorage(JSON.stringify([{ ...nft, burnTxs: [1] }])))).toEqual([]);
  });

  it("convierte el formato anterior (burnTx + burnConfirmed)", () => {
    const { burnTxs: _omit, ...legacyBase } = nft;
    const legacy = [
      legacyBase,
      { ...legacyBase, policyId: "22".repeat(28), burnTx: T1 },
      { ...legacyBase, policyId: "33".repeat(28), burnTx: T2, burnConfirmed: true },
    ];
    expect(loadMinted(memoryStorage(JSON.stringify(legacy))).map(burnState)).toEqual([
      "none",
      "pending",
      "confirmed",
    ]);
  });
});

describe("estado de la quema", () => {
  it("sin quema, enviada (pendiente) y confirmada", () => {
    expect(burnState(nft)).toBe("none");
    const sent = withBurnAttempt(nft, T1);
    expect(burnState(sent)).toBe("pending");
    expect(shownBurnTx(sent)).toBe(T1);
    expect(burnState({ ...sent, burnConfirmedTx: T1 })).toBe("confirmed");
  });

  it("solo confirma con al menos 1 confirmación", () => {
    const a = withBurnAttempt(nft, T1);
    const b = withBurnAttempt({ ...nft, policyId: "11".repeat(28) }, T2);
    const out = applyBurnConfirmations(
      [nft, a, b],
      new Map([
        [T1, 2],
        [T2, null],
      ]),
    );
    expect(out.map(burnState)).toEqual(["none", "confirmed", "pending"]);
  });

  it("reintento: si se confirma el primer intento, la quema queda confirmada", () => {
    const retried = withBurnAttempt(withBurnAttempt(nft, T1), T2);
    expect(retried.burnTxs).toEqual([T1, T2]);
    expect(pendingBurnTxs([retried])).toEqual([T1, T2]);
    const [out] = applyBurnConfirmations(
      [retried],
      new Map([
        [T1, 1],
        [T2, null],
      ]),
    );
    expect(burnState(out)).toBe("confirmed");
    expect(shownBurnTx(out)).toBe(T1);
    expect(pendingBurnTxs([out])).toEqual([]);
  });
});
