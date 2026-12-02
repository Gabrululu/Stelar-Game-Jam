/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_STELLAR_NETWORK?: "testnet" | "mainnet";
  readonly VITE_STELLAR_RPC_URL?: string;
  /** Contrato Soroban del hub (ver ../contracts). Vacío = juegos sin datos on-chain y acciones deshabilitadas. */
  readonly VITE_ARCADE_CONTRACT_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
