/**
 * Cliente del contrato `arcade` (../contracts/contracts/arcade). Lee la especificación
 * desde RPC con `contract.Client.from`; la interfaz de abajo la tipa a mano.
 * Lectura = simulación (`tx.result`, gratis). Escritura = `tx.signAndSend()` con la wallet.
 */
import { contract } from "@stellar/stellar-sdk";
import { stellarConfig } from "@/lib/stellar";
import { loadKit } from "./walletKit";

/** 1 XLM = 10 000 000 stroops. */
export const STROOPS = 10_000_000n;
export const toStroops = (xlm: number) => BigInt(Math.round(xlm * Number(STROOPS)));
export const fromStroops = (s: bigint) => Number(s) / Number(STROOPS);

export interface OnchainGame {
  creator: string;
  fee: bigint;
  verifier: string | undefined;
  plays: bigint;
  tips: bigint;
}

export interface OnchainEntry {
  player: string;
  score: bigint;
  ledger: number;
}

type Tx<T> = Promise<contract.AssembledTransaction<T>>;

interface ArcadeMethods {
  register_game(args: {
    creator: string;
    id: string;
    fee: bigint;
    verifier: string | undefined;
  }): Tx<null>;
  update_game(args: { id: string; fee: bigint; verifier: string | undefined }): Tx<null>;
  game(args: { id: string }): Tx<OnchainGame>;
  submit_score(args: { player: string; id: string; score: bigint }): Tx<number | undefined>;
  leaderboard(args: { id: string }): Tx<OnchainEntry[]>;
  best_score(args: { id: string; player: string }): Tx<bigint | undefined>;
  season(args: { id: string }): Tx<number>;
  reset_board(args: { by: string; id: string }): Tx<number>;
  tip(args: { from: string; id: string; amount: bigint }): Tx<bigint>;
}

/** Códigos de `Error` del contrato. */
export const ARCADE_ERRORS: Record<number, string> = {
  1: "Ese juego ya está registrado on-chain",
  2: "El juego no está registrado on-chain",
  3: "Id de juego inválido (1 a 64 caracteres)",
  4: "La tarifa no puede ser negativa",
  5: "El monto debe ser mayor que 0",
  6: "Tu wallet no es admin del contrato",
};

/** Traduce errores de simulación/envío (p. ej. "Error(Contract, #2)") a un mensaje legible. */
export function describeContractError(e: unknown): string {
  const msg = (e as Error)?.message ?? String(e);
  const code = /Error\(Contract, #(\d+)\)/.exec(msg)?.[1];
  if (code && ARCADE_ERRORS[Number(code)]) return ARCADE_ERRORS[Number(code)]!;
  if (/balance is not sufficient|resulting balance is not within the allowed range/i.test(msg)) {
    return "Saldo de XLM insuficiente";
  }
  if (/reject|declin|cancel/i.test(msg)) return "Firma cancelada en la wallet";
  return msg.length > 200 ? `${msg.slice(0, 200)}…` : msg;
}

const isGameNotFound = (e: unknown) => /Error\(Contract, #2\)/.test((e as Error)?.message ?? "");

/** Firma con la wallet conectada (formato que espera `contract.Client`). */
const walletSigner: NonNullable<contract.ClientOptions["signTransaction"]> = async (xdr, opts) => {
  const kit = await loadKit();
  return kit.signTransaction(xdr, {
    networkPassphrase: opts?.networkPassphrase ?? stellarConfig.networkPassphrase,
    ...(opts?.address ? { address: opts.address } : {}),
  });
};

let readClient: Promise<contract.Client & ArcadeMethods> | undefined;

function client(publicKey?: string): Promise<contract.Client & ArcadeMethods> {
  if (!stellarConfig.arcadeContractId) {
    return Promise.reject(new Error("Configura VITE_ARCADE_CONTRACT_ID para usar el contrato."));
  }
  const make = () =>
    contract.Client.from({
      contractId: stellarConfig.arcadeContractId,
      rpcUrl: stellarConfig.rpcUrl,
      networkPassphrase: stellarConfig.networkPassphrase,
      ...(publicKey ? { publicKey, signTransaction: walletSigner } : {}),
    }) as Promise<contract.Client & ArcadeMethods>;
  if (publicKey) return make();
  readClient ??= make().catch((e: unknown) => {
    readClient = undefined;
    throw e;
  });
  return readClient;
}

async function send<T>(tx: contract.AssembledTransaction<T>): Promise<{ hash: string; result: T }> {
  const sent = await tx.signAndSend();
  const hash = sent.sendTransactionResponse?.hash ?? sent.getTransactionResponse?.txHash ?? "";
  return { hash, result: sent.result };
}

// ----- Lecturas -------------------------------------------------------------------

/** Estado on-chain del juego, o `null` si no está registrado. */
export async function readGame(id: string): Promise<OnchainGame | null> {
  try {
    return (await (await client()).game({ id })).result;
  } catch (e) {
    if (isGameNotFound(e)) return null;
    throw e;
  }
}

/** Temporada actual del leaderboard (0 si el contrato aún no tiene temporadas). */
export async function readSeason(id: string): Promise<number> {
  try {
    return Number((await (await client()).season({ id })).result ?? 0);
  } catch {
    return 0;
  }
}

/** Cualquier admin del contrato (`by` firma): empieza una temporada nueva del leaderboard. */
export async function resetBoardOnchain(by: string, id: string) {
  return send(await (await client(by)).reset_board({ by, id }));
}

/** Mejor puntaje de la temporada actual de un jugador en un juego (o `null` si nunca jugó). */
export async function readBestScore(id: string, player: string): Promise<number | null> {
  const best = (await (await client()).best_score({ id, player })).result;
  return best === undefined || best === null ? null : Number(best);
}

export async function readLeaderboard(id: string): Promise<OnchainEntry[]> {
  return (await (await client()).leaderboard({ id })).result ?? [];
}

// ----- Escrituras (firma la wallet) -----------------------------------------------

export async function registerGame(creator: string, id: string, feeXlm: number, verifier?: string) {
  const tx = await (
    await client(creator)
  ).register_game({ creator, id, fee: toStroops(feeXlm), verifier });
  return send(tx);
}

// ----- Verifier anti-trampa (/api/score/*) -----------------------------------------

export interface ScoreSession {
  token: string;
  startedAt: number;
  /** Semilla de la partida (juegos con replay, p. ej. Lumen Runner). */
  seed: number;
  rule: import("@/lib/score-rules").ScoreRule;
  verifier: string;
}

async function postJson<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `El verifier respondió ${res.status}`);
  return data;
}

/** Abre una sesión de juego en el verifier (marca el inicio de la partida). */
export function startScoreSession(gameId: string, player: string): Promise<ScoreSession> {
  return postJson<ScoreSession>("/api/score/session", { gameId, player });
}

/**
 * Envía un puntaje. Si el juego tiene verifier, la simulación pide su firma: se manda la
 * transacción al verifier con el token de sesión, y la wallet firma la versión co-firmada.
 */
export async function submitScoreOnchain(
  player: string,
  id: string,
  score: number,
  sessionToken?: string,
  replay?: unknown,
) {
  const c = await client(player);
  let tx = await c.submit_score({ player, id, score: BigInt(Math.max(0, Math.floor(score))) });
  if (tx.needsNonInvokerSigningBy().length > 0) {
    if (!sessionToken)
      throw new Error("Este juego exige una sesión del verifier: empieza la partida de nuevo");
    const { tx: cosigned } = await postJson<{ tx: string }>("/api/score/cosign", {
      token: sessionToken,
      tx: tx.toJSON(),
      replay,
    });
    tx = c.txFromJSON<number | undefined>(cosigned);
  }
  return send(tx);
}

export async function tipOnchain(from: string, id: string, amountXlm: number) {
  const tx = await (await client(from)).tip({ from, id, amount: toStroops(amountXlm) });
  return send(tx);
}
