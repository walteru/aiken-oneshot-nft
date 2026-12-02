import { describe, expect, it } from "vitest";
import { ChainReadError, checkWalletNetwork, koiosTxStatus, type TxStatus } from "./koios";

const URL = "https://preprod.koios.rest/api/v1";
const json = (body: unknown, status = 200): typeof fetch =>
  (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
const A = "ab".repeat(32);
const B = "cd".repeat(32);

describe("koiosTxStatus", () => {
  it("devuelve las confirmaciones por hash (null si Koios no la conoce)", async () => {
    const status = await koiosTxStatus(
      URL,
      json([
        { tx_hash: A, num_confirmations: 3 },
        { tx_hash: B, num_confirmations: null },
      ]),
    )([A, B]);
    expect(status.get(A)).toBe(3);
    expect(status.get(B)).toBeNull();
  });

  it("propaga errores HTTP, de red y respuestas inesperadas", async () => {
    await expect(koiosTxStatus(URL, json({}, 429))([A])).rejects.toThrow(/429.*límite/);
    const offline = (async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    await expect(koiosTxStatus(URL, offline)([A])).rejects.toBeInstanceOf(ChainReadError);
    await expect(koiosTxStatus(URL, json({ no: "array" }))([A])).rejects.toThrow(/inesperada/);
  });

  it("sin hashes no consulta", async () => {
    const never = (async () => {
      throw new Error("no debería llamarse");
    }) as unknown as typeof fetch;
    expect((await koiosTxStatus(URL, never)([])).size).toBe(0);
  });
});

describe("checkWalletNetwork", () => {
  const statusOf =
    (m: Record<string, number | null>): TxStatus =>
    async (hs: string[]) =>
      new Map(hs.map((h) => [h, m[h] ?? null]));

  it("preprod si Koios conoce alguna tx de las UTxOs de la wallet", async () => {
    expect(await checkWalletNetwork([A, B], statusOf({ [B]: 12 }))).toBe("preprod");
  });

  it("no encontrada (no verificada) si Koios Preprod no conoce ninguna", async () => {
    expect(await checkWalletNetwork([A, B], statusOf({}))).toBe("not-found");
  });

  it("indexación tardía: con una sola UTxO conocida alcanza para preprod", async () => {
    // Wallet de Preprod recién fondeada: la UTxO nueva (A) todavía no está en
    // Koios, pero otra (B) sí. Nunca debe quedar como "not-found".
    expect(await checkWalletNetwork([A, B], statusOf({ [B]: 0 }))).toBe("preprod");
  });

  it("desconocido sin UTxOs o si Koios falla", async () => {
    expect(await checkWalletNetwork([], statusOf({}))).toBe("unknown");
    const failing: TxStatus = async () => {
      throw new ChainReadError("Koios respondió 500");
    };
    expect(await checkWalletNetwork([A], failing)).toBe("unknown");
  });
});
