import { Networks } from "@stellar/stellar-sdk";

/**
 * Configuración única de red Stellar para la app.
 * Por defecto todo apunta a testnet; mainnet exige un RPC propio (VITE_STELLAR_RPC_URL).
 */
export type StellarNetwork = "testnet" | "mainnet";

const network: StellarNetwork =
  import.meta.env.VITE_STELLAR_NETWORK === "mainnet" ? "mainnet" : "testnet";

const DEFAULTS = {
  testnet: {
    rpcUrl: "https://soroban-testnet.stellar.org",
    horizonUrl: "https://horizon-testnet.stellar.org",
    passphrase: Networks.TESTNET,
    friendbotUrl: "https://friendbot.stellar.org",
    explorer: "https://stellar.expert/explorer/testnet",
    label: "Stellar Testnet",
  },
  mainnet: {
    rpcUrl: "",
    horizonUrl: "https://horizon.stellar.org",
    passphrase: Networks.PUBLIC,
    friendbotUrl: null,
    explorer: "https://stellar.expert/explorer/public",
    label: "Stellar Mainnet",
  },
} as const;

const base = DEFAULTS[network];

export const stellarConfig = {
  network,
  label: base.label,
  rpcUrl: import.meta.env.VITE_STELLAR_RPC_URL || base.rpcUrl,
  horizonUrl: base.horizonUrl,
  networkPassphrase: base.passphrase,
  friendbotUrl: base.friendbotUrl,
  explorer: base.explorer,
  /** Contrato del hub (ver ../contracts). Vacío = juegos sin datos on-chain y acciones deshabilitadas. */
  arcadeContractId: import.meta.env.VITE_ARCADE_CONTRACT_ID || "",
};

if (network === "mainnet" && !stellarConfig.rpcUrl) {
  console.warn(
    "VITE_STELLAR_RPC_URL es obligatorio en mainnet: https://developers.stellar.org/docs/data/apis/rpc/providers",
  );
}

export const isOnchainEnabled = () => Boolean(stellarConfig.arcadeContractId);
export const txUrl = (hash: string) => `${stellarConfig.explorer}/tx/${hash}`;
export const accountUrl = (address: string) => `${stellarConfig.explorer}/account/${address}`;
export const contractUrl = (id: string) => `${stellarConfig.explorer}/contract/${id}`;
