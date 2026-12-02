// Consultas a Koios (Preprod) que SÍ propagan errores, para dos cosas:
// - saber si una tx ya está confirmada (estado de la quema);
// - advertir si la wallet podría no estar en Preprod: CIP-30 solo informa
//   networkId 0 ("alguna testnet"), así que una wallet en Preview pasa ese chequeo.

export class ChainReadError extends Error {
  name = "ChainReadError";
}

/** Confirmaciones por hash; `null` = Koios Preprod no conoce la tx. */
export type TxStatus = (hashes: string[]) => Promise<Map<string, number | null>>;

type KoiosTxStatus = { tx_hash: string; num_confirmations: number | null };

export function koiosTxStatus(
  baseUrl: string,
  fetchImpl: typeof fetch = (...a) => fetch(...a),
): TxStatus {
  return async (hashes: string[]): Promise<Map<string, number | null>> => {
    if (hashes.length === 0) return new Map();
    let res: Response;
    try {
      res = await fetchImpl(`${baseUrl}/tx_status`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ _tx_hashes: hashes }),
      });
    } catch (e) {
      throw new ChainReadError(`Sin conexión con Koios (${(e as Error).message})`);
    }
    if (!res.ok) {
      const hint = res.status === 429 ? " (límite de pedidos, probá en un rato)" : "";
      throw new ChainReadError(`Koios respondió ${res.status}${hint}`);
    }
    const data: unknown = await res.json().catch(() => null);
    if (!Array.isArray(data)) throw new ChainReadError("Respuesta inesperada de Koios");
    return new Map((data as KoiosTxStatus[]).map((r) => [r.tx_hash, r.num_confirmations]));
  };
}

/**
 * - `preprod`: Koios Preprod conoce alguna tx de las UTxOs de la wallet.
 * - `not-found`: no conoce ninguna. Puede ser otra testnet (Preview…) o una
 *   wallet de Preprod recién fondeada que Koios todavía no indexó: NO es
 *   evidencia suficiente para rechazar, solo para advertir.
 * - `unknown`: sin UTxOs o sin respuesta de Koios.
 */
export type NetworkCheck = "preprod" | "not-found" | "unknown";

/** Las UTxOs de la wallet vienen de txs de su red: se buscan en Koios Preprod. */
export async function checkWalletNetwork(
  utxoTxHashes: string[],
  txStatus: TxStatus,
): Promise<NetworkCheck> {
  const sample = [...new Set(utxoTxHashes)].slice(0, 10); // un solo pedido a Koios
  if (sample.length === 0) return "unknown";
  try {
    const status = await txStatus(sample);
    return sample.some((h) => (status.get(h) ?? null) !== null) ? "preprod" : "not-found";
  } catch {
    return "unknown";
  }
}
