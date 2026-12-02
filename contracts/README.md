# Contratos · Stellar Arcade Hub

Workspace Soroban (`soroban-sdk` 30, protocolo 30 de testnet). Un contrato: `arcade` (`contracts/arcade`).

**Desplegado en testnet** (2026-11-30): `CCHQQ2LGG3PUORDBJHJOBGDZV7RA3OM3WTNIMFV4356MGK4JI34FXXHY`, alias CLI `arcade`, admin `arcade-admin`, token = SAC de XLM `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`. Juegos de ejemplo registrados: `lumen-runner`, `soroban-tactics` (0.5 XLM), `friendbot-frenzy`, `anchor-wars` (1 XLM), `horizon-chess`.

## Contrato `arcade`

Registro de juegos, leaderboards on-chain y propinas/tarifas en XLM.

### Modelo

| Clave (storage) | Tipo | Contenido |
| --- | --- | --- |
| `Admin`, `Token` (instance) | `Address` | Admin del contrato y SAC de XLM |
| `Game(id)` (persistent) | `Game` | `creator`, `fee` (stroops por partida), `verifier: Option<Address>`, `plays`, `tips` |
| `Board(id)` (persistent) | `Vec<Entry>` | Top 10 (`MAX_BOARD`), de mayor a menor, una entrada por jugador |
| `Best(id, player)` (persistent) | `u64` | Récord personal |

`id` es el slug del juego en la web (`String`, 1 a 64 bytes). Las entradas persistentes renuevan su TTL a 30 días cada vez que se tocan.

### Funciones

| Función | Firma requerida | Qué hace |
| --- | --- | --- |
| `__constructor(admin, token)` | (deploy) | Guarda admin y SAC de XLM |
| `register_game(creator, id, fee, verifier)` | `creator` | Registra un juego. Error si ya existe |
| `update_game(id, fee, verifier)` | creador | Cambia tarifa o verifier |
| `submit_score(player, id, score) -> Option<u32>` | `player` (+ `verifier` si existe) | Cobra `fee` al jugador a favor del creador, cuenta la partida y, si mejora su récord, actualiza el top. Devuelve la posición (1 = primero) o `None` |
| `tip(from, id, amount) -> i128` | `from` | Transfiere `amount` stroops al creador; devuelve el total de propinas |
| `game(id)`, `leaderboard(id)`, `best_score(id, player)` | — | Lecturas (simulación, gratis) |
| `admin()`, `token()`, `set_admin(new)`, `upgrade(wasm_hash)` | admin | Administración |

Eventos: `GameRegistered`, `ScoreSubmitted` (incluye `rank`), `Tipped`. Errores: `GameExists=1`, `GameNotFound=2`, `InvalidId=3`, `InvalidFee=4`, `InvalidAmount=5`.

### Decisiones

- **Pagos dentro del contrato.** Tarifa y propina se mueven con el SAC de XLM en la misma invocación: una transacción Soroban admite una sola operación, así que no se mezcla con pagos clásicos.
- **Anti-trampa opcional.** Sin `verifier`, el puntaje es lo que el jugador firme (falsificable). Con `verifier`, un servidor debe co-firmar la entrada de auth de `submit_score`; esa firma cubre los argumentos exactos (jugador, juego, puntaje), así que no sirve para otro puntaje. En testnet los 5 juegos usan `arcade-verifier` (`GD3RD65NH3DLOMQWM3Q3ZIK6QWWDR75Y75RMSU7N5F4KWLJ3RGXVUWOG`); el servicio está en `web/src/lib/verifier/`.
- Activar o quitar el verifier: `stellar contract invoke --id arcade --source-account <creador> --network testnet -- update_game --id <juego> --fee <stroops> --verifier '"G..."'` (o `--verifier null`).
- **Top acotado.** El leaderboard se limita a 10 para que el costo de lectura/escritura sea constante; el historial completo se reconstruye con los eventos `ScoreSubmitted`.
- **Empates.** Quien llegó primero queda arriba.
- **La tarifa se cobra en cada partida**, mejore o no el récord.

## Comandos

```sh
cargo test                      # 13 tests
stellar contract build          # requiere stellar-cli v30+
```

Despliegue en testnet:

```sh
stellar keys generate arcade-admin --network testnet --fund
XLM_SAC=$(stellar contract id asset --asset native --network testnet)
stellar contract deploy --wasm target/wasm32v1-none/release/arcade.wasm \
  --source-account arcade-admin --network testnet --alias arcade \
  -- --admin arcade-admin --token "$XLM_SAC"
stellar contract bindings typescript --network testnet --id arcade \
  --output-dir ../web/src/contracts/arcade
```

Luego copia el ID en `web/.env` como `VITE_ARCADE_CONTRACT_ID`.
