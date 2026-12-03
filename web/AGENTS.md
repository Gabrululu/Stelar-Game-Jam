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
- Contrato `arcade` en testnet: `CCHQQ2LGG3PUORDBJHJOBGDZV7RA3OM3WTNIMFV4356MGK4JI34FXXHY` (`VITE_ARCADE_CONTRACT_ID` en `.env`; alias CLI `arcade`, admin `arcade-admin`). Los 5 juegos de ejemplo están registrados con `arcade-admin` como creador, así que sus propinas y tarifas van a esa cuenta. Admins: dueño `arcade-admin` (`GCDW…LUCO`, único que puede `upgrade`/`add_admin`) y adicional `GBK7YOS5ZKVDXVQOWKWJTZJCFQT7TCM2RLHNRZHCOBCZEQAVQACOTS2I` (modera y reinicia).
- Cliente: `src/services/arcadeContract.ts` (`contract.Client.from(...)` lee la spec desde RPC + interfaz tipada a mano; montos en stroops como `bigint`). Lectura = simulación (`tx.result`), escritura = `tx.signAndSend()` con la firma de la wallet. Si cambias la interfaz del contrato, actualiza `ArcadeMethods` y `ARCADE_ERRORS`.
- Una transacción Soroban lleva exactamente una operación; no mezcles pagos clásicos con la invocación (si una partida cobra tarifa, el contrato debe mover el XLM vía su SAC).

## Verifier anti-trampa

- Los 5 juegos de ejemplo tienen `verifier` = `arcade-verifier` (`GD3RD65NH3DLOMQWM3Q3ZIK6QWWDR75Y75RMSU7N5F4KWLJ3RGXVUWOG`): `submit_score` exige su co-firma además de la del jugador.
- Servidor: `src/lib/verifier/verifier.server.ts`, rutas `POST /api/score/session` (token HMAC con juego, jugador e inicio) y `POST /api/score/cosign` (recibe `AssembledTransaction.toJSON()`, valida y firma solo la entrada de auth del verifier). Secreto `ARCADE_VERIFIER_SECRET` (`.dev.vars` en local, `wrangler secret put` en producción); la clave HMAC se deriva de él.
- Se valida la **entrada de auth** (contrato, `submit_score`, sin sub-invocaciones, jugador y juego del token, puntaje plausible), no solo la operación: es la firma lo que se podría reutilizar. La firma vence en ~60 ledgers.
- Reglas de plausibilidad por juego en `src/lib/score-rules.ts` (mínimo de segundos, puntos/s, tope, vencimiento de sesión). Las usa también la UI.
- **Un puntaje por sesión**: tras co-firmar se guarda `session:<nonce>` en KV (TTL = duración de la sesión + 10 min); reutilizar el token → 409. KV no es atómico (dos peticiones simultáneas podrían pasar), pero el contrato solo guarda el mejor puntaje por jugador.
- **Replay (Lumen Runner)**: `src/games/lumen-runner/sim.ts` es una simulación determinista (60 ticks/s, aritmética entera, PRNG mulberry32) que corre igual en el navegador y en el verifier. La sesión trae una `seed`; al enviar, el cliente manda `replay = { jumps, ticks }` y el verifier recalcula el puntaje: debe coincidir exacto y los ticks no pueden superar el tiempo real de la sesión (+2 s). Juegos con replay: `src/games/replay.ts`.
- `GET /api/score/session` devuelve la dirección del verifier (la UI la usa para registrar juegos nuevos con anti-trampa por defecto).
- **Rate limit** por IP en `/api/*` (binding `API_LIMITER`, 30/min por cubo: `score`, `games`, `report`, `covers`), en `src/lib/server/runtime.server.ts`.
- Pruebas e2e usadas (testnet + dev): sin co-firma no se envía; partida corta, token alterado, sesión de otro juego y puntaje inflado → 403; replay más rápido que la sesión o puntaje distinto al replay → 403; sin replay → 400; honesto → co-firmado y on-chain; misma sesión otra vez → 409.

## Estado de la app

- `src/lib/arcade-store.tsx` separa metadatos de catálogo (`GameMeta`: título, descripción, portada, controles; no viven on-chain) del estado on-chain (`game.chain`: creador, tarifa, partidas, propinas, verifier, leaderboard). `chain` es `undefined` mientras carga (también en SSR, para no desajustar la hidratación), `null` si el juego no está registrado o falta el contrato, y `"error"` si falló la red. La UI muestra "—" en vez de inventar números.
- El catálogo curado (`CATALOG`) son los 5 juegos registrados en testnet. Los juegos publicados desde la UI se registran on-chain y sus metadatos (título, género, descripción, portada, build, contrato) se guardan en **Cloudflare KV** (binding `GAMES`, clave `game:<id>`).
- `src/lib/games/games.server.ts` (rutas en `src/routes/api/`): `GET /api/games` → `{ games, admin }`; `POST /api/games` publica `{ meta, txHash, signature, timestamp }`; `PUT /api/games` edita; `POST /api/moderate` oculta/muestra; `POST /api/report` reporta (uno por IP y día); `POST /api/covers` sube portada (PNG/JPG/WebP/GIF ≤ 1 MB, en KV `cover:<uuid>`, caduca en 24 h si ningún juego la reclama) y `GET /api/cover/<uuid>` la sirve.
- Firmas **SEP-53** (`Keypair.verifyMessage` del SDK; la wallet firma con `kit.signMessage`). Mensaje en `src/lib/games/meta.ts`: acción, id, sha256 de los metadatos normalizados y timestamp (válido 10 min). Publicar exige además la tx de `register_game` (da el creador; el contrato no admite ids repetidos). Editar: firma del creador guardado. Moderar: firma de cualquier admin del contrato (`admins()` = dueño + adicionales, cache 1 min; el cliente envía `signer`). Los ocultos solo los ven los admins.
- Valida longitudes, género, URLs `https://`/`ipfs://` (o `/demo/*.html` del hub y `/api/cover/<uuid>`) y `contractId` `C...`.
- El RPC solo guarda ~7 días de transacciones: los metadatos deben guardarse justo después de registrar (la UI lo hace y reintenta si el RPC aún no indexa la tx).
- Tipos mínimos de `cloudflare:workers` y `KVNamespace` en `src/cloudflare-env.d.ts` (sin `@cloudflare/workers-types`). En local, `vite dev` simula KV en `.wrangler/state`.
- Reproductores (`src/components/arcade/play/`): **Lumen Runner** es jugable (canvas + replay verificado; sin wallet = práctica). Juegos con `buildUrl` → `IframePlayer` (protocolo `postMessage` + `public/arcade-sdk.js`, doc en `../docs/GAME_PROTOCOL.md`, demo en `public/demo/lumen-clicker.html`, publicada en producción como juego comunitario `lumen-clicker` (creador `arcade-admin`, con verifier, regla por defecto); el iframe se monta solo en el cliente). El resto conserva la "partida de prueba" (puntaje generado dentro de la regla; lo demás es real).
- En local, un iframe con sandbox sin `allow-same-origin` no puede pedir recursos a `localhost` (protección de red local de Chromium); en producción no aplica. Las demos `/demo/` sí llevan `allow-same-origin`; URLs absolutas del propio hub no.
- Perfil de jugador `/player/$address`: mejor puntaje por juego (`best_score`) y puesto en el top 10, ambos de la temporada actual.
- **Temporadas del leaderboard**: `OnchainState.season` (lee `season(id)`; 0 si falla). Cualquier admin ve "Reiniciar leaderboard (admin)" en la pestaña del leaderboard (`resetLeaderboard` → `reset_board(by, id)`, firma su wallet). Lumen Runner está en la temporada 1 desde el 2026-12-02.
- Favicon/iconos/OG en `public/` (generados), meta tags en `__root.tsx` y por juego en `game.$id.tsx`. Para juegos de la comunidad, el `loader` de `/game/$id` lee KV con la server function `fetchStoredGame` (`src/lib/games/games.functions.ts`), así el SSR y el OG traen título, descripción y portada (sin portada → `og-image.png`; ocultos → meta genéricas). `src/lib/site.ts`: `SITE_URL` (sobrescribible con `VITE_SITE_URL` si cambia el dominio).

## Decisiones

- Despliegue: Cloudflare Workers con `@cloudflare/vite-plugin` y `wrangler.jsonc` (main `src/server.ts`). Sin nitro. Dev server en el puerto 3010. Producción: https://stellar-arcade-hub.mintedinpe.workers.dev (`pnpm run deploy`, no `pnpm deploy`).
- CI: `../.github/workflows/ci.yml` (web: lint, tipos, tests, build; contrato: `cargo test`). Tests de servidor usan `src/test/cloudflare-workers.mock.ts` (KV en memoria) vía alias en `vitest.config.ts`.
- Las variables `VITE_*` (ver `.env.example`) se incrustan al compilar.
