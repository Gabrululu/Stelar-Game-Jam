/**
 * Stellar adapter: único punto de integración para wallet y transacciones. Todo es real.
 *
 * - Wallet (Stellar Wallets Kit), balance XLM (Horizon) y Friendbot.
 * - Juegos: puntajes, propinas y publicación invocan el contrato `arcade`
 *   (VITE_ARCADE_CONTRACT_ID, ver `./arcadeContract`). Sin contrato configurado, fallan con
 *   un mensaje claro en vez de simular.
 */
import { Horizon, StrKey } from "@stellar/stellar-sdk";
import { isOnchainEnabled, stellarConfig, txUrl } from "@/lib/stellar";
import { loadKit } from "./walletKit";
import {
  describeContractError,
  readBestScore,
  resetBoardOnchain,
  registerGame,
  startScoreSession,
  submitScoreOnchain,
  tipOnchain,
  type ScoreSession,
} from "./arcadeContract";

export type { ScoreSession };

export const NETWORK_LABEL = stellarConfig.label;
export const EXPLORER_TX = txUrl;

export interface WalletInfo {
  address: string;
  balance: number;
  /** false si la cuenta aún no existe en la red (sin fondear). */
  funded: boolean;
}

export interface PublishGameInput {
  title: string;
  creatorAddress: string;
  feeXlm: number;
}

let horizonServer: Horizon.Server | undefined;
const horizon = () => (horizonServer ??= new Horizon.Server(stellarConfig.horizonUrl));

const isNotFound = (e: unknown) =>
  (e as { response?: { status?: number } })?.response?.status === 404 ||
  (e as { name?: string })?.name === "NotFoundError";

function requireContract() {
  if (!isOnchainEnabled()) {
    throw new Error("El contrato arcade no está configurado (VITE_ARCADE_CONTRACT_ID)");
  }
}

export const isValidAddress = (addr: string) => StrKey.isValidEd25519PublicKey(addr);

export function truncateAddress(addr: string, start = 2, end = 4) {
  if (!addr) return "";
  return `${addr.slice(0, start)}...${addr.slice(-end)}`;
}

// ----- Wallet ---------------------------------------------------------------------

export async function getBalance(address: string): Promise<{ balance: number; funded: boolean }> {
  try {
    const account = await horizon().loadAccount(address);
    const native = account.balances.find((b) => b.asset_type === "native");
    return { balance: native ? Number(native.balance) : 0, funded: true };
  } catch (e) {
    if (isNotFound(e)) return { balance: 0, funded: false };
    throw e;
  }
}

export async function connectWallet(): Promise<WalletInfo> {
  const kit = await loadKit();
  const { address } = await kit.authModal();
  return { address, ...(await getBalance(address)) };
}

export async function disconnectWallet(): Promise<void> {
  const kit = await loadKit();
  await kit.disconnect().catch(() => {});
}

/** Fondea una cuenta de testnet con Friendbot (10 000 XLM de prueba). */
export async function fundWithFriendbot(address: string): Promise<void> {
  if (!stellarConfig.friendbotUrl) throw new Error("Friendbot solo existe en testnet.");
  const res = await fetch(`${stellarConfig.friendbotUrl}?addr=${encodeURIComponent(address)}`);
  // 400 = la cuenta ya estaba fondeada.
  if (!res.ok && res.status !== 400) throw new Error(`Friendbot respondió ${res.status}`);
}

// ----- Juegos (contrato arcade) ---------------------------------------------------

/** Propina en XLM al creador del juego, vía contrato. */
export async function tipGame(
  from: string,
  gameId: string,
  amount: number,
): Promise<{ hash: string; balance: number }> {
  requireContract();
  if (!(amount > 0)) throw new Error("El monto debe ser mayor que 0");
  try {
    const { hash } = await tipOnchain(from, gameId, amount);
    const { balance } = await getBalance(from);
    return { hash, balance };
  } catch (e) {
    throw new Error(describeContractError(e));
  }
}

/** Abre una partida vigilada por el verifier (juegos con verifier on-chain). */
export async function startVerifiedPlay(gameId: string, player: string): Promise<ScoreSession> {
  requireContract();
  return startScoreSession(gameId, player);
}

/** Envía un puntaje al contrato. `sessionToken` es obligatorio si el juego tiene verifier. */
export async function submitScore(
  gameId: string,
  player: string,
  score: number,
  sessionToken?: string,
  replay?: unknown,
): Promise<{ hash: string; rank: number | undefined }> {
  requireContract();
  try {
    const { hash, result } = await submitScoreOnchain(player, gameId, score, sessionToken, replay);
    return { hash, rank: result ?? undefined };
  } catch (e) {
    throw new Error(describeContractError(e));
  }
}

/**
 * Registra un juego en el contrato. La wallet conectada debe ser la del creador (firma).
 * Con `verifier`, los puntajes exigen la co-firma del verifier del hub (anti-trampa).
 */
export async function publishGame(
  input: PublishGameInput,
  connected: string | undefined,
  verifier?: string,
): Promise<{ id: string; hash: string }> {
  requireContract();
  if (!connected) throw new Error("Conecta tu wallet para publicar");
  if (connected !== input.creatorAddress) {
    throw new Error(
      "La wallet del creador debe ser la wallet conectada (es quien firma el registro)",
    );
  }
  const slug = input.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 56);
  const id = `${slug || "juego"}-${Math.random().toString(36).slice(2, 6)}`;
  try {
    const { hash } = await registerGame(input.creatorAddress, id, input.feeXlm, verifier);
    return { id, hash };
  } catch (e) {
    throw new Error(describeContractError(e));
  }
}

/** Mejor puntaje del jugador en cada juego (lecturas en paralelo, sin firma). */
export async function playerBestScores(
  player: string,
  gameIds: string[],
): Promise<Record<string, number | null>> {
  requireContract();
  const entries = await Promise.all(
    gameIds.map(async (id) => [id, await readBestScore(id, player).catch(() => null)] as const),
  );
  return Object.fromEntries(entries);
}

/** Reinicia el leaderboard (temporada nueva). Firma la wallet del admin del contrato. */
export async function resetLeaderboard(
  admin: string,
  gameId: string,
): Promise<{ hash: string; season: number }> {
  requireContract();
  try {
    const { hash, result } = await resetBoardOnchain(admin, gameId);
    return { hash, season: Number(result) };
  } catch (e) {
    throw new Error(describeContractError(e));
  }
}
