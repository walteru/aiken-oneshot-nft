// Persistencia local de los NFTs acuñados: para quemar hace falta recordar la
// semilla y el nombre con que se parametrizó la política.

import type { NftParams } from "./nft";

export type MintedNft = NftParams & {
  policyId: string;
  mintTx: string;
  /**
   * Todas las txs de quema enviadas, en orden. Se conservan los intentos
   * anteriores: si se confirma uno viejo después de reintentar, igual cuenta.
   */
  burnTxs: string[];
  /** La tx de quema que Koios informó con al menos 1 confirmación. */
  burnConfirmedTx?: string;
};

export type BurnState = "none" | "pending" | "confirmed";

export const burnState = (m: MintedNft): BurnState =>
  m.burnConfirmedTx ? "confirmed" : m.burnTxs.length ? "pending" : "none";

/** Tx de quema a mostrar: la confirmada o, si no hay, el último intento. */
export const shownBurnTx = (m: MintedNft): string | undefined =>
  m.burnConfirmedTx ?? m.burnTxs.at(-1);

/** Hashes de quema todavía sin confirmar (todos los intentos de cada NFT pendiente). */
export const pendingBurnTxs = (list: MintedNft[]): string[] =>
  list.filter((m) => burnState(m) === "pending").flatMap((m) => m.burnTxs);

/** Agrega un intento de quema sin descartar los anteriores. */
export const withBurnAttempt = (m: MintedNft, tx: string): MintedNft => ({
  ...m,
  burnTxs: [...m.burnTxs, tx],
});

/** Marca como confirmada la quema si cualquiera de sus intentos tiene ≥1 confirmación. */
export function applyBurnConfirmations(
  list: MintedNft[],
  confirmations: Map<string, number | null>,
): MintedNft[] {
  return list.map((m) => {
    if (burnState(m) !== "pending") return m;
    const confirmed = m.burnTxs.find((h) => (confirmations.get(h) ?? 0) >= 1);
    return confirmed ? { ...m, burnConfirmedTx: confirmed } : m;
  });
}

const KEY = "oneshot-nft:minted";

const isString = (x: unknown): x is string => typeof x === "string";

/**
 * Valida una entrada guardada y la normaliza. Acepta también el formato
 * anterior (`burnTx` + `burnConfirmed`) y lo convierte al actual.
 */
function toMinted(x: unknown): MintedNft | null {
  if (!x || typeof x !== "object") return null;
  const m = x as Record<string, unknown>;
  const seed = m.seed as Record<string, unknown> | undefined;
  if (
    !isString(m.tokenName) ||
    !isString(m.policyId) ||
    !isString(m.mintTx) ||
    !seed ||
    !isString(seed.txHash) ||
    typeof seed.outputIndex !== "number"
  )
    return null;

  let burnTxs: string[] = [];
  let burnConfirmedTx: string | undefined;
  if (Array.isArray(m.burnTxs)) {
    if (!m.burnTxs.every(isString)) return null;
    burnTxs = m.burnTxs;
    if (m.burnConfirmedTx !== undefined) {
      if (!isString(m.burnConfirmedTx)) return null;
      burnConfirmedTx = m.burnConfirmedTx;
    }
  } else if (isString(m.burnTx)) {
    burnTxs = [m.burnTx];
    if (m.burnConfirmed === true) burnConfirmedTx = m.burnTx;
  }

  return {
    seed: { txHash: seed.txHash, outputIndex: seed.outputIndex },
    tokenName: m.tokenName,
    policyId: m.policyId,
    mintTx: m.mintTx,
    burnTxs,
    ...(burnConfirmedTx ? { burnConfirmedTx } : {}),
  };
}

export function loadMinted(storage: Pick<Storage, "getItem"> = localStorage): MintedNft[] {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.map(toMinted).filter((m): m is MintedNft => m !== null);
  } catch {
    return [];
  }
}

export function saveMinted(list: MintedNft[], storage: Pick<Storage, "setItem"> = localStorage): void {
  storage.setItem(KEY, JSON.stringify(list));
}
