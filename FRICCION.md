# Registro de fricción (Developer Experience)

Notas tomadas mientras construía el proyecto, para el feedback del hackatón
(qué fue fácil y qué costó). Continúa el registro de `cardano-vesting`.

## Fácil

- **Reusar la configuración de `cardano-vesting`** (Aiken por npm, Vite 8 con
  polyfills y proxy `/koios`, CI de dos jobs): el scaffold llevó minutos.
- **Validador parametrizado en Aiken** (`validator oneshot(seed, token_name)`):
  el blueprint CIP-57 declara los parámetros con su esquema, y Mesh los aplica
  con `applyParamsToScript(code, [mConStr0([txHash, index]), nameHex], "Mesh")`.
- **`assets.tokens(self.mint, policy_id) |> dict.to_pairs`** permite exigir en
  una sola comparación "exactamente 1 unidad de este nombre y nada más".

## Fricción

| # | Dónde | Qué pasó | Cómo lo resolví |
|---|---|---|---|
| 1 | Mesh | Un `MeshTxBuilder` sin `fetcher` falla en `complete()` con `MISSING_FETCHER` ("outputs … are given by reference only") aunque `txIn` reciba el monto y la dirección. **Peor:** los tests negativos (`rejects.toThrow()`) pasaban igual, por el motivo equivocado. | `OfflineFetcher` con las UTxOs simuladas, y los negativos exigen un mensaje de rechazo del script. Se confirmó mutando el contrato: cada regla quitada rompe el test que la cubre. |
| 2 | Aiken | Un test `fail` pasa ante *cualquier* error, incluido un `expect` mal armado en el propio test. | Mutaciones del validador (quitar cada condición) y ver que fallen exactamente los tests esperados. |
| 3 | oxlint | `react(set-state-in-effect)` marca `setState` dentro de `useEffect` para leer las wallets instaladas. | Inicializar el estado con `useState(() => BrowserWallet.getInstalledWallets())`. |
| 4 | Diseño | Para quemar hay que volver a parametrizar la política con la **misma semilla y nombre**: si se pierden, el NFT no se puede quemar desde la app. | Se guardan en `localStorage` (por navegador). Ampliación posible: leer la semilla de la tx de mint en Koios. |
| 5 | CIP-30 | `getNetworkId()` devuelve 0 para cualquier testnet: una wallet en Preview pasa el chequeo y falla recién al armar la tx contra Koios Preprod. | Al conectar, consultar `tx_status` en Koios Preprod con los hashes de las UTxOs de la wallet. Si no conoce ninguno **no se rechaza** (una UTxO recién recibida puede no estar indexada todavía): se conecta con una advertencia. |
| 6 | UX | `submitTx` devuelve el hash apenas la wallet acepta la tx, no cuando se confirma: marcar «Quemado» en ese momento impedía reintentar si la tx no entraba. | Estado «enviada» + consulta periódica de `tx_status` hasta tener 1 confirmación; el botón permite reintentar mientras tanto. Se guardan todos los intentos (`burnTxs`), porque el primero puede confirmarse después de reintentar. |
