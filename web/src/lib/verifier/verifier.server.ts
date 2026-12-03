/**
 * Verifier anti-trampa del contrato `arcade`.
 *
 * 1. `POST /api/score/session` { gameId, player } → token HMAC (juego, jugador, inicio).
 * 2. `POST /api/score/cosign` { token, tx } → valida la entrada de auth del verifier dentro
 *    de la transacción simulada (contrato, función, jugador, juego, puntaje plausible) y la
 *    firma con ARCADE_VERIFIER_SECRET. El jugador firma y envía después con su wallet.
 *
 * Se valida la entrada de auth y no solo la operación: la firma viaja dentro de esa entrada,
 * así que es lo único que un tramposo podría reutilizar en otra transacción.
 *
 * - Juegos con replay (`src/games/replay.ts`): el puntaje se recalcula con la semilla de la
 *   sesión y las entradas del jugador; debe coincidir exactamente.
 * - Resto: reglas de plausibilidad (`score-rules.ts`).
 * - Cada sesión co-firma un solo puntaje (marca en KV `session:<nonce>`).
 */
import {
  Address,
  Keypair,
  Operation,
  contract,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { stellarConfig } from "@/lib/stellar";
import { maxAllowedScore, ruleFor } from "@/lib/score-rules";
import { REPLAY_GAMES } from "@/games/replay";
import {
  HttpError,
  gamesKv,
  handle as baseHandle,
  rateLimit,
  readJson,
} from "@/lib/server/runtime.server";

/** La firma del verifier vence a los ~5 min (ledgers de ~5 s). */
const AUTH_TTL_LEDGERS = 60;
const MAX_ID_LEN = 64;

const handle = (fn: () => Promise<unknown>) => baseHandle(fn, "Error interno del verifier");

// ----- Configuración ------------------------------------------------------------

let keypair: Keypair | undefined;
function verifierKeypair(): Keypair {
  if (keypair) return keypair;
  const secret = process.env["ARCADE_VERIFIER_SECRET"];
  if (!secret) throw new HttpError(503, "El verifier no está configurado (ARCADE_VERIFIER_SECRET)");
  if (!stellarConfig.arcadeContractId) throw new HttpError(503, "Falta VITE_ARCADE_CONTRACT_ID");
  try {
    keypair = Keypair.fromSecret(secret);
  } catch {
    throw new HttpError(503, "ARCADE_VERIFIER_SECRET no es una clave secreta Stellar válida");
  }
  return keypair;
}

let clientPromise: Promise<contract.Client> | undefined;
function arcadeClient(): Promise<contract.Client> {
  clientPromise ??= contract.Client.from({
    contractId: stellarConfig.arcadeContractId,
    rpcUrl: stellarConfig.rpcUrl,
    networkPassphrase: stellarConfig.networkPassphrase,
    publicKey: verifierKeypair().publicKey(),
  }).catch((e: unknown) => {
    clientPromise = undefined;
    throw e;
  });
  return clientPromise;
}

// ----- Tokens de sesión (HMAC, sin estado) -----------------------------------------

interface Session {
  g: string; // gameId
  p: string; // player
  t: number; // inicio (ms)
  n: string; // nonce
  s: number; // semilla (juegos con replay)
}

const enc = new TextEncoder();
const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
const fromB64url = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

let hmacKey: Promise<CryptoKey> | undefined;
function sessionKey(): Promise<CryptoKey> {
  // Derivada del secreto del verifier: no hace falta otra variable.
  hmacKey ??= crypto.subtle.importKey(
    "raw",
    enc.encode(`arcade-session:${process.env["ARCADE_VERIFIER_SECRET"]}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
  return hmacKey;
}

async function signSession(s: Session): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify(s)));
  const mac = new Uint8Array(
    await crypto.subtle.sign("HMAC", await sessionKey(), enc.encode(body)),
  );
  return `${body}.${b64url(mac)}`;
}

async function readSession(token: unknown): Promise<Session> {
  if (typeof token !== "string" || !token.includes("."))
    throw new HttpError(400, "Token de sesión inválido");
  const [body, mac] = token.split(".") as [string, string];
  let ok = false;
  try {
    ok = await crypto.subtle.verify("HMAC", await sessionKey(), fromB64url(mac), enc.encode(body));
  } catch {
    ok = false;
  }
  if (!ok) throw new HttpError(403, "Token de sesión inválido");
  return JSON.parse(new TextDecoder().decode(fromB64url(body))) as Session;
}

// ----- Validación de la entrada de auth --------------------------------------------

function verifierEntry(
  op: Operation.InvokeHostFunction,
  verifier: string,
): xdr.SorobanAuthorizationEntry {
  const mine = (op.auth ?? []).filter((entry) => {
    const creds = entry.credentials;
    const address =
      creds.type === "sorobanCredentialsAddress"
        ? creds.address.address
        : creds.type === "sorobanCredentialsAddressV2"
          ? creds.addressV2.address
          : undefined;
    return address !== undefined && Address.fromScAddress(address).toString() === verifier;
  });
  if (mine.length !== 1) throw new HttpError(400, "La transacción no pide la firma del verifier");
  return mine[0]!;
}

function checkInvocation(entry: xdr.SorobanAuthorizationEntry, s: Session, replay: unknown) {
  const root = entry.rootInvocation;
  if (root.subInvocations.length > 0) throw new HttpError(403, "Invocación no permitida");
  const fn = root.function;
  if (fn.type !== "sorobanAuthorizedFunctionTypeContractFn") {
    throw new HttpError(403, "Invocación no permitida");
  }
  const call = fn.contractFn;
  const contractId = Address.fromScAddress(call.contractAddress).toString();
  if (
    contractId !== stellarConfig.arcadeContractId ||
    String(call.functionName) !== "submit_score"
  ) {
    throw new HttpError(403, "Solo se co-firma arcade.submit_score");
  }
  const [player, gameId, score] = call.args.map((a) => scValToNative(a)) as [
    string,
    string,
    bigint,
  ];
  if (player !== s.p || gameId !== s.g)
    throw new HttpError(403, "El puntaje no corresponde a esta sesión");

  const elapsed = (Date.now() - s.t) / 1000;
  const rule = ruleFor(s.g);
  if (elapsed > rule.maxSeconds)
    throw new HttpError(403, "La sesión de juego venció; empieza otra partida");

  const replayGame = REPLAY_GAMES[s.g];
  if (replayGame) {
    let result: { score: number; ticks: number };
    try {
      const r = replayGame.check(replay, rule.maxSeconds * replayGame.ticksPerSecond);
      // Reproducir también puede fallar (p. ej. una acción ilegal en un juego por turnos).
      result = replayGame.score(s.s, r as never);
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
    // No se puede haber jugado más rápido que el tiempo real (2 s de margen de red).
    if (result.ticks / replayGame.ticksPerSecond > elapsed + 2) {
      throw new HttpError(403, "La partida dura más que la sesión: replay no válido");
    }
    if (typeof score !== "bigint" || score !== BigInt(result.score)) {
      throw new HttpError(
        403,
        `El puntaje no coincide con la partida: el replay da ${result.score.toLocaleString("en-US")}`,
      );
    }
    return { player, gameId, score: result.score, max: result.score };
  }

  if (elapsed < rule.minSeconds) {
    throw new HttpError(403, `Partida demasiado corta (mínimo ${rule.minSeconds} s)`);
  }
  const max = maxAllowedScore(rule, elapsed);
  if (typeof score !== "bigint" || score < 0n || score > BigInt(max)) {
    throw new HttpError(
      403,
      `Puntaje no plausible: máximo ${max.toLocaleString("en-US")} tras ${Math.floor(elapsed)} s`,
    );
  }
  return { player, gameId, score: Number(score), max };
}

// ----- Handlers -------------------------------------------------------------------

const SESSION_PREFIX = "session:";
const sessionUsed = async (n: string) => (await gamesKv().get(SESSION_PREFIX + n)) !== null;

export function handleVerifierInfo(): Promise<Response> {
  return handle(async () => ({ verifier: verifierKeypair().publicKey() }));
}

export function handleSession(request: Request): Promise<Response> {
  return handle(async () => {
    await rateLimit(request, "score");
    const verifier = verifierKeypair().publicKey();
    const { gameId, player } = await readJson(request);
    if (typeof gameId !== "string" || gameId.length === 0 || gameId.length > MAX_ID_LEN) {
      throw new HttpError(400, "gameId inválido");
    }
    if (typeof player !== "string" || !/^G[A-Z2-7]{55}$/.test(player))
      throw new HttpError(400, "player inválido");
    const seed = crypto.getRandomValues(new Uint32Array(1))[0]! | 0;
    const session: Session = {
      g: gameId,
      p: player,
      t: Date.now(),
      n: crypto.randomUUID(),
      s: seed,
    };
    return {
      token: await signSession(session),
      startedAt: session.t,
      seed,
      rule: ruleFor(gameId),
      verifier,
    };
  });
}

export function handleCosign(request: Request): Promise<Response> {
  return handle(async () => {
    await rateLimit(request, "score");
    const kp = verifierKeypair();
    const verifier = kp.publicKey();
    const { token, tx: txJson, replay } = await readJson(request);
    const session = await readSession(token);
    if (await sessionUsed(session.n)) {
      throw new HttpError(409, "Esta partida ya envió su puntaje; empieza otra");
    }
    if (typeof txJson !== "string" || txJson.length > 20_000)
      throw new HttpError(400, "Transacción inválida");

    const client = await arcadeClient();
    let tx: contract.AssembledTransaction<unknown>;
    try {
      tx = client.txFromJSON(txJson);
    } catch {
      throw new HttpError(400, "Transacción inválida");
    }
    const op = tx.built?.operations[0];
    if (!op || op.type !== "invokeHostFunction" || tx.built!.operations.length !== 1) {
      throw new HttpError(400, "Transacción inválida");
    }
    const checked = checkInvocation(
      verifierEntry(op as Operation.InvokeHostFunction, verifier),
      session,
      replay,
    );

    const latest = await new rpc.Server(stellarConfig.rpcUrl).getLatestLedger();
    await tx.signAuthEntries({
      address: verifier,
      expiration: latest.sequence + AUTH_TTL_LEDGERS,
      signAuthEntry: contract.basicNodeSigner(kp, stellarConfig.networkPassphrase).signAuthEntry,
    });
    // Un solo puntaje por sesión. KV no es atómico: dos peticiones simultáneas podrían pasar,
    // pero el contrato solo guarda el mejor puntaje por jugador, así que no da ventaja.
    await gamesKv().put(SESSION_PREFIX + session.n, String(checked.score), {
      expirationTtl: Math.max(60, ruleFor(session.g).maxSeconds + 600),
    });
    return { tx: tx.toJSON(), score: checked.score, max: checked.max };
  });
}
