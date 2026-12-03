/** URL pública del hub (para og:image y enlaces absolutos). Sobrescribible con VITE_SITE_URL. */
export const SITE_URL = (
  (import.meta.env["VITE_SITE_URL"] as string | undefined) ||
  "https://stellar-arcade-hub.mintedinpe.workers.dev"
).replace(/\/$/, "");

export const SITE_NAME = "Stellar Arcade Hub";
export const SITE_DESCRIPTION =
  "Juegos indie con leaderboards, propinas y anti-trampa on-chain en Stellar Testnet.";
export const OG_IMAGE = `${SITE_URL}/og-image.png`;
