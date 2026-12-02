import { BrowserWallet, KoiosProvider, type Wallet } from "@meshsdk/core";
import { useEffect, useState } from "react";
import { NETWORK, buildBurnTx, buildMintTx, type Chain, type NftParams } from "./lib/nft";
import { checkWalletNetwork, koiosTxStatus } from "./lib/koios";
import {
  applyBurnConfirmations,
  burnState,
  loadMinted,
  pendingBurnTxs,
  saveMinted,
  shownBurnTx,
  withBurnAttempt,
  type MintedNft,
} from "./lib/storage";
import "./App.css";

// Koios público (sin API key) a través del proxy de Vite: ver vite.config.ts.
// VITE_KOIOS_URL permite apuntar a otro endpoint al desplegar.
const KOIOS_URL: string = import.meta.env.VITE_KOIOS_URL ?? `${window.location.origin}/koios`;
const chain: Chain = { fetcher: new KoiosProvider(KOIOS_URL) };
const txStatus = koiosTxStatus(KOIOS_URL);
const CONFIRM_POLL_MS = 20_000; // un bloque ~20 s

const explorer = (path: string): string => `https://${NETWORK}.cardanoscan.io/${path}`;
const short = (s: string, n = 8): string => (s.length > 2 * n ? `${s.slice(0, n)}…${s.slice(-n)}` : s);

/** Mensaje legible de un error de Mesh o de la wallet (CIP-30 rechaza con objetos). */
function errorText(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (e && typeof e === "object" && "info" in e) return String((e as { info: unknown }).info);
  return JSON.stringify(e);
}

type Log = { kind: "ok" | "err" | "warn" | "info"; text: string; tx?: string };

export default function App() {
  const [installed] = useState<Wallet[]>(() => BrowserWallet.getInstalledWallets());
  const [wallet, setWallet] = useState<BrowserWallet | null>(null);
  const [address, setAddress] = useState("");
  const [name, setName] = useState("MiNFT");
  const [minted, setMinted] = useState<MintedNft[]>(loadMinted);
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<Log[]>([]);

  const push = (l: Log): void => setLog((prev) => [l, ...prev].slice(0, 20));

  useEffect(() => {
    saveMinted(minted);
  }, [minted]);

  // Quemas enviadas y todavía sin confirmar (todos sus intentos): se consulta
  // Koios hasta que alguno se confirme.
  const pendingBurns = pendingBurnTxs(minted).join(",");
  useEffect(() => {
    if (!pendingBurns) return;
    const poll = async (): Promise<void> => {
      try {
        const status = await txStatus(pendingBurns.split(","));
        setMinted((prev) => applyBurnConfirmations(prev, status));
      } catch {
        // Koios no respondió: se reintenta en el próximo ciclo.
      }
    };
    void poll();
    const t = setInterval(poll, CONFIRM_POLL_MS);
    return () => clearInterval(t);
  }, [pendingBurns]);

  async function connect(id: string): Promise<void> {
    try {
      const w = await BrowserWallet.enable(id);
      if ((await w.getNetworkId()) !== 0) {
        push({ kind: "err", text: "La wallet está en mainnet: cambiala a Preprod." });
        return;
      }
      // networkId 0 vale para cualquier testnet (Preprod, Preview…): se buscan
      // las UTxOs de la wallet en Koios Preprod. No encontrarlas no prueba que
      // sea otra red (Koios puede no haber indexado una UTxO recién recibida),
      // así que se conecta igual y solo se advierte.
      const utxos = await w.getUtxos();
      const net = await checkWalletNetwork(
        utxos.map((u) => u.input.txHash),
        txStatus,
      );
      setWallet(w);
      setAddress(await w.getChangeAddress());
      if (net === "preprod") push({ kind: "info", text: `Conectado a ${id} (Preprod)` });
      else
        push({
          kind: "warn",
          text:
            net === "not-found"
              ? `Conectado a ${id}, pero sus UTxOs no aparecen en Preprod. Si la wallet está en Preview u otra testnet, cambiala a Preprod; si recibiste tADA hace instantes, esperá un bloque.`
              : `Conectado a ${id}. No se pudo confirmar que esté en Preprod (wallet sin UTxOs o Koios sin respuesta): verificá la red en la wallet.`,
        });
    } catch (e) {
      push({ kind: "err", text: `No se pudo conectar: ${errorText(e)}` });
    }
  }

  /** Firma (parcial: la política no firma) y envía con la propia wallet. */
  async function signAndSubmit(unsigned: string): Promise<string> {
    if (!wallet) throw new Error("Sin wallet");
    const signed = await wallet.signTx(unsigned, true);
    return wallet.submitTx(signed);
  }

  async function run(label: string, fn: () => Promise<string>): Promise<void> {
    setBusy(true);
    try {
      const tx = await fn();
      push({ kind: "ok", text: `${label}: enviada`, tx });
    } catch (e) {
      push({ kind: "err", text: `${label}: ${errorText(e)}` });
    } finally {
      setBusy(false);
    }
  }

  const onMint = (): Promise<void> =>
    run("Acuñar", async () => {
      if (!wallet) throw new Error("Conectá una wallet primero");
      const { tx, params, policy } = await buildMintTx(chain, wallet, name.trim());
      const hash = await signAndSubmit(tx);
      setMinted((prev) => [
        { ...params, policyId: policy.policyId, mintTx: hash, burnTxs: [] },
        ...prev,
      ]);
      return hash;
    });

  const onBurn = (nft: MintedNft): Promise<void> =>
    run("Quemar", async () => {
      if (!wallet) throw new Error("Conectá una wallet primero");
      const params: NftParams = { seed: nft.seed, tokenName: nft.tokenName };
      const hash = await signAndSubmit(await buildBurnTx(chain, wallet, params));
      setMinted((prev) =>
        prev.map((m) => (m.policyId === nft.policyId ? withBurnAttempt(m, hash) : m)),
      );
      return hash;
    });

  // La alerta muestra solo el último evento, si es un error o una advertencia.
  const alert = log[0]?.kind === "err" || log[0]?.kind === "warn" ? log[0] : null;

  return (
    <main>
      <header>
        <h1>NFT one-shot</h1>
        <p className="sub">
          Minting policy en Aiken (Plutus V3) · {NETWORK}. Cada NFT usa una UTxO de tu wallet como
          semilla: como una UTxO se gasta una sola vez, nadie puede volver a acuñarlo.
        </p>
      </header>

      <section className="card" aria-labelledby="wallet-h">
        <h2 id="wallet-h">1 · Wallet</h2>
        {wallet ? (
          <p className="mono small break">{address}</p>
        ) : installed.length ? (
          <div className="row">
            {installed.map((w) => (
              <button key={w.id} onClick={() => connect(w.id)}>
                <img src={w.icon} alt="" width={18} height={18} /> {w.name}
              </button>
            ))}
          </div>
        ) : (
          <p>
            No hay wallets CIP-30. Instalá <a href="https://www.lace.io/">Lace</a>, pasala a{" "}
            <b>Preprod</b> y cargá tADA del{" "}
            <a href="https://docs.cardano.org/cardano-testnets/tools/faucet">faucet</a>. Hace falta
            colateral (5 tADA).
          </p>
        )}
      </section>

      <section className="card" aria-labelledby="mint-h">
        <h2 id="mint-h">2 · Acuñar</h2>
        <label>
          Nombre del NFT (hasta 32 bytes)
          <input value={name} maxLength={32} onChange={(e) => setName(e.target.value)} />
        </label>
        <button className="primary" disabled={!wallet || busy || !name.trim()} onClick={onMint}>
          {busy ? "Procesando…" : "Acuñar 1 unidad"}
        </button>
      </section>

      {alert && (
        <div className={`alert ${alert.kind}`} role="alert">
          {alert.text}
        </div>
      )}

      <section className="card" aria-labelledby="minted-h">
        <h2 id="minted-h">3 · NFTs acuñados desde este navegador</h2>
        {minted.length === 0 && <p className="small">Todavía no acuñaste ninguno.</p>}
        <ul className="list">
          {minted.map((m) => {
            const burn = burnState(m);
            const burnTx = shownBurnTx(m);
            return (
              <li key={m.policyId}>
                <div className="grow">
                  <b>{m.tokenName}</b>
                  <div className="mono small">
                    policy{" "}
                    <a href={explorer(`tokenPolicy/${m.policyId}`)} target="_blank" rel="noreferrer">
                      {short(m.policyId)}
                    </a>
                  </div>
                  <div className="mono small">
                    mint{" "}
                    <a href={explorer(`transaction/${m.mintTx}`)} target="_blank" rel="noreferrer">
                      {short(m.mintTx)}
                    </a>
                    {burnTx && (
                      <>
                        {" "}
                        · burn{" "}
                        <a href={explorer(`transaction/${burnTx}`)} target="_blank" rel="noreferrer">
                          {short(burnTx)}
                        </a>
                        {burn === "pending" && m.burnTxs.length > 1 && ` (intento ${m.burnTxs.length})`}
                      </>
                    )}
                  </div>
                  {burn === "pending" && (
                    <div className="small pending" role="status">
                      Quema enviada, esperando confirmación. Si no se confirma en unos minutos,
                      reintentá.
                    </div>
                  )}
                </div>
                <button disabled={!wallet || busy || burn === "confirmed"} onClick={() => onBurn(m)}>
                  {burn === "confirmed" ? "Quemado" : burn === "pending" ? "Reintentar quema" : "Quemar"}
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      {log.length > 0 && (
        <section className="card" aria-labelledby="log-h">
          <h2 id="log-h">Actividad</h2>
          <ul className="log" aria-live="polite">
            {log.map((l, i) => (
              <li key={i} className={l.kind}>
                {l.text}{" "}
                {l.tx && (
                  <a className="mono" href={explorer(`transaction/${l.tx}`)} target="_blank" rel="noreferrer">
                    {short(l.tx)}
                  </a>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
