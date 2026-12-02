# Stellar Arcade Hub · web

Hub de juegos indie con wallet, propinas y leaderboards en Stellar (TanStack Start + React 19 + Tailwind 4). Gestor de paquetes: **pnpm**.

## Contexto Stellar (léelo antes de tocar código on-chain)

- Guía oficial para agentes: https://skills.stellar.org (dApp: `/skills/dapp/SKILL.md`, contratos: `/skills/smart-contracts/SKILL.md`, datos/RPC: `/skills/data/SKILL.md`).
- MCP de Stellar (Raven) configurado en `../.mcp.json` para consultar docs, RPC y ecosistema.
- Red por defecto: **testnet** (protocolo 30). `src/lib/stellar.ts` es la única fuente de configuración (RPC, Horizon, passphrase, explorer, Friendbot). Usa las constantes `Networks.*` del SDK, nunca literales.
- SDK: `@stellar/stellar-sdk` v17 (ESM, Node ≥ 22.12). No instales `@stellar/stellar-base` por separado.
- Wallets: Stellar Wallets Kit **v2 desde JSR** (`@creit-tech/stellar-wallets-kit`, alias en `.npmrc`). Es un singleton que usa APIs del navegador: se carga con `import()` solo en el cliente (`src/services/walletKit.ts`), nunca en SSR. No uses `defaultModules()` (rompe el build por el módulo de MetaMask). Freighter ahora se llama Varial.
- Toda la lógica de wallet y transacciones pasa por `src/services/stellarAdapter.ts`; la UI no importa el SDK directamente.
  - Siempre real: `connectWallet`, `getBalance`, `fundWithFriendbot`.
  - Juegos: `submitScore`, `tipGame`, `startVerifiedPlay` y `publishGame` siempre invocan `arcade`. No hay modo simulado: sin `VITE_ARCADE_CONTRACT_ID` fallan con un mensaje claro y la UI deshabilita las acciones.
- Contrato `arcade` en testnet: `CCHQQ2LGG3PUORDBJHJOBGDZV7RA3OM3WTNIMFV4356MGK4JI34FXXHY` (`VITE_ARCADE_CONTRACT_ID` en `.env`; alias CLI `arcade`, admin `arcade-admin`). Los 5 juegos de ejemplo están registrados con `arcade-admin` como creador, así que sus propinas y tarifas van a esa cuenta.
- Cliente: `src/services/arcadeContract.ts` (`contract.Client.from(...)` lee la spec desde RPC + interfaz tipada a mano; montos en stroops como `bigint`). Lectura = simulación (`tx.result`), escritura = `tx.signAndSend()` con la firma de la wallet. Si cambias la interfaz del contrato, actualiza `ArcadeMethods` y `ARCADE_ERRORS`.
- Una transacción Soroban lleva exactamente una operación; no mezcles pagos clásicos con la invocación (si una partida cobra tarifa, el contrato debe mover el XLM vía su SAC).

## Verifier anti-trampa

- Los 5 juegos de ejemplo tienen `verifier` = `arcade-verifier` (`GD3RD65NH3DLOMQWM3Q3ZIK6QWWDR75Y75RMSU7N5F4KWLJ3RGXVUWOG`): `submit_score` exige su co-firma además de la del jugador.
- Servidor: `src/lib/verifier/verifier.server.ts`, rutas `POST /api/score/session` (token HMAC con juego, jugador e inicio) y `POST /api/score/cosign` (recibe `AssembledTransaction.toJSON()`, valida y firma solo la entrada de auth del verifier). Secreto `ARCADE_VERIFIER_SECRET` (`.dev.vars` en local, `wrangler secret put` en producción); la clave HMAC se deriva de él.
- Se valida la **entrada de auth** (contrato, `submit_score`, sin sub-invocaciones, jugador y juego del token, puntaje plausible), no solo la operación: es la firma lo que se podría reutilizar. La firma vence en ~60 ledgers.
- Reglas de plausibilidad por juego en `src/lib/score-rules.ts` (mínimo de segundos, puntos/s, tope, vencimiento de sesión). Las usa también la UI.
- Límite conocido: los tokens no son de un solo uso (sin estado); dentro de una sesión se pueden enviar varios puntajes, pero todos acotados por la regla. Para un juego real, el build (iframe) debería reportar el puntaje al servidor, que es quien decide.
- Prueba e2e usada: sin co-firma no se envía; partida corta, token alterado, sesión de otro juego y puntaje inflado → 403; honesto → co-firmado y on-chain.

## Estado de la app

- `src/lib/arcade-store.tsx` separa metadatos de catálogo (`GameMeta`: título, descripción, portada, controles; no viven on-chain) del estado on-chain (`game.chain`: creador, tarifa, partidas, propinas, verifier, leaderboard). `chain` es `undefined` mientras carga (también en SSR, para no desajustar la hidratación), `null` si el juego no está registrado o falta el contrato, y `"error"` si falló la red. La UI muestra "—" en vez de inventar números.
- El catálogo curado (`CATALOG`) son los 5 juegos registrados en testnet. Los juegos publicados desde la UI se registran on-chain y sus metadatos (título, género, descripción, portada, build, contrato) se guardan en **Cloudflare KV** (binding `GAMES`, clave `game:<id>`).
- `src/lib/games/games.server.ts` + ruta `src/routes/api/games.ts`: `GET /api/games` lista; `POST /api/games` { meta, txHash } guarda. Prueba de propiedad: el servidor lee `txHash` del RPC y exige que sea la tx exitosa de `arcade.register_game` para ese mismo id (el contrato no admite ids repetidos). Primera escritura gana (409 después); no hay edición todavía (requeriría firma del creador, p. ej. SEP-53). Valida longitudes, género, URLs `https://`/`ipfs://` y `contractId` `C...`.
- El RPC solo guarda ~7 días de transacciones: los metadatos deben guardarse justo después de registrar (la UI lo hace y reintenta si el RPC aún no indexa la tx).
- Tipos mínimos de `cloudflare:workers` y `KVNamespace` en `src/cloudflare-env.d.ts` (sin `@cloudflare/workers-types`). En local, `vite dev` simula KV en `.wrangler/state`.
- "Partida de prueba": ningún juego tiene build aún, así que el puntaje se genera en el cliente dentro de la regla del juego; sesión, co-firma del verifier, firma de la wallet y contrato son reales.

## Decisiones

- Despliegue: Cloudflare Workers con `@cloudflare/vite-plugin` y `wrangler.jsonc` (main `src/server.ts`). Sin nitro. Dev server en el puerto 3010.
- Las variables `VITE_*` (ver `.env.example`) se incrustan al compilar.
