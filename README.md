# aiken-oneshot-nft

[![CI](https://github.com/walteru/aiken-oneshot-nft/actions/workflows/ci.yml/badge.svg?branch=dev)](https://github.com/walteru/aiken-oneshot-nft/actions/workflows/ci.yml)

NFT único en Cardano con una **minting policy one-shot** escrita en Aiken, y una
página mínima para acuñarlo y quemarlo con una wallet CIP-30 (Lace) sobre
**Preprod**. Proyecto de práctica para el DevEx Hackathon de Cardano (10/12/2026).

## Cómo funciona

La política se parametriza con una `OutputReference` (la **semilla**) y con el
nombre del activo:

```aiken
validator oneshot(seed: OutputReference, token_name: AssetName) {
  mint(redeemer: Action, policy_id: PolicyId, self: Transaction) { … }
}
```

| Redeemer | Regla |
|---|---|
| `Mint` | La tx consume la semilla **y** el mint de esta política es exactamente `{token_name: 1}`. |
| `Burn` | El mint de esta política es exactamente `{token_name: -1}` (no hace falta la semilla). |

Una UTxO se puede gastar una sola vez, así que solo una transacción en toda la
historia de la cadena puede acuñar bajo esa política: el resultado es un NFT
único. Cada semilla produce un `policyId` distinto.

Fuera de alcance: metadata CIP-25/CIP-68, colecciones y marketplace.

### En la página

- **Red:** CIP-30 solo informa `networkId` 0 ("alguna testnet"). Al conectar se
  buscan en Koios Preprod hasta 10 UTxOs de la wallet; si no aparece ninguna, se
  conecta igual con una advertencia (puede ser Preview u otra testnet, o una UTxO
  recién recibida que Koios todavía no indexó).
- **Quema:** tras enviarla queda como «enviada» y la página consulta Koios cada
  20 s hasta ver la confirmación; mientras tanto se puede reintentar. Se guardan
  todos los intentos: si se confirma uno anterior, la quema cuenta igual.

## Estructura

| Ruta | Qué es |
|---|---|
| `onchain/validators/oneshot.ak` | Política y sus tests (11). |
| `onchain/plutus.json` | Blueprint CIP-57 (generado con `aiken build`). |
| `app/src/lib/nft.ts` | Off-chain con Mesh 1.9: parametrizar la política, `buildMintTx`, `buildBurnTx`. |
| `app/src/lib/nft.test.ts` | Arma las txs con UTxOs simuladas y evalúa el script localmente. |
| `app/src/lib/storage.ts` | Guarda en `localStorage` la semilla y el nombre de cada NFT (hacen falta para quemarlo) y el estado de la quema. |
| `app/src/lib/koios.ts` | Consultas a Koios Preprod: confirmación de txs y chequeo de que la wallet esté en Preprod. |
| `app/src/App.tsx` | Página: conectar wallet, acuñar, listar y quemar. |
| `FRICCION.md` | Qué fue fácil y qué costó. |

## Requisitos

- Node 22 (`nvm use`, ver `.nvmrc`).
- Para usar la página: Lace (u otra wallet CIP-30) en **Preprod**, con tADA del
  [faucet](https://docs.cardano.org/cardano-testnets/tools/faucet) y colateral (5 tADA).

## Comandos

```bash
# contrato (Aiken se instala por npm, versión fijada en aiken.toml: v1.1.24)
cd onchain
npm i
npm run check            # aiken check: tests del contrato
npm run build            # aiken build: regenera plutus.json
npm run fmt              # aiken fmt

# app
cd ../app
npm i
npm run sync-contract    # aiken build + copia plutus.json a src/
npm test                 # vitest run
npm run lint             # oxlint
npm run build            # tsc -b && vite build
npm run dev              # http://localhost:5179, con proxy /koios → Koios preprod
```

Si cambiás el contrato, corré `npm run sync-contract`: el CI exige que los dos
`plutus.json` sean iguales y estén al día.

## Tests

- **Aiken (11):** mint de 1 unidad ok; rechaza 2 unidades, otro nombre, nombre
  válido + otro nombre, mint sin consumir la semilla, segundo mint de la misma
  política y mint vacío; burn ok sin la semilla; burn rechaza acuñar, otro
  nombre y más de una unidad.
- **Vitest (26):** el `policyId` depende de la semilla y del nombre; mint y burn
  armados y aprobados por el script; rechazo del script en segundo mint, 2
  unidades, otro nombre y mint con el redeemer `Burn`; avisos sin colateral o
  sin el NFT; persistencia local y estado de la quema; consultas a Koios y
  detección de una wallet en otra testnet.
- Los tests negativos se validaron mutando el contrato (quitando cada regla):
  cada mutación rompe exactamente los tests que la cubren.

## Preprod

Pendiente para un próximo sprint: todavía no se acuñó ni quemó un NFT en
Preprod con esta versión. Por ahora la validación es local (tests de Aiken,
tests off-chain que evalúan el script y prueba de la página con una wallet
simulada).

| Acción | Transacción |
|---|---|
| Mint | _pendiente_ |
| Burn | _pendiente_ |

## Licencia

MIT
