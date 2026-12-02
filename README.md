# Stellar Arcade Hub

Hub de juegos indie sobre Stellar: catálogo de juegos HTML5, wallet real, propinas en XLM y leaderboards on-chain (Soroban).

| Carpeta | Qué hay |
| --- | --- |
| `web/` | App TanStack Start + React 19 + Tailwind 4 (pnpm, Cloudflare Workers) |
| `contracts/` | Workspace Soroban (`soroban-sdk` 30, protocolo 30 de testnet) con el contrato `arcade` |
| `.mcp.json` | Servidor MCP de Stellar (Raven) para agentes |

## Requisitos

- Node.js ≥ 22.12 y pnpm 10
- Rust ≥ 1.84 con `rustup target add wasm32v1-none`
- Stellar CLI (`stellar --version`); se recomienda la v30 para coincidir con el protocolo de testnet

## Web

```sh
cd web
cp .env.example .env
pnpm install
pnpm dev        # http://localhost:3010
pnpm test
pnpm build
```

Conecta una wallet de testnet (Varial/Freighter, xBull, Lobstr, Albedo, Rabet, Hana). Si la cuenta no existe aún, el botón "Fondear con Friendbot" la crea.

## Contratos

```sh
cd contracts
cargo test
stellar contract build
stellar keys generate arcade-admin --network testnet --fund
XLM_SAC=$(stellar contract id asset --asset native --network testnet)
stellar contract deploy --wasm target/wasm32v1-none/release/arcade.wasm --source-account arcade-admin \
  --network testnet --alias arcade -- --admin arcade-admin --token "$XLM_SAC"
stellar contract bindings typescript --network testnet --id arcade --output-dir ../web/src/contracts/arcade
```

Copia el ID desplegado en `web/.env` como `VITE_ARCADE_CONTRACT_ID`. El despliegue actual de testnet está en `contracts/README.md`.

## Raven (MCP de Stellar)

`.mcp.json` ya registra `stellar-raven` (`https://raven.stellar.org/mcp`). En Claude Code ejecuta `/mcp` → `stellar-raven` → Authenticate e inicia sesión en el navegador.

Guía para agentes: https://skills.stellar.org
