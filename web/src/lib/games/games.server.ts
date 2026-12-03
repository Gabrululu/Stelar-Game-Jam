/**
 * Metadatos de juegos publicados desde la UI, en Cloudflare KV (binding `GAMES`). El estado
 * económico (creador, tarifa, puntajes, propinas) sigue viviendo en el contrato `arcade`.
 *
 * - `GET  /api/games`          → { games, admin, admins } (los ocultos van marcados `hidden`).
 * - `POST /api/games`          → publica: { meta, txHash, signature, timestamp }.
 * - `PUT  /api/games`          → edita:   { meta, signature, timestamp }.
 * - `POST /api/moderate`       → oculta o muestra (cualquier admin del contrato).
 * - `POST /api/report`         → reporta un juego (cualquiera, con rate limit).
 * - `POST /api/covers`         → sube una portada (≤ 1 MB) → { url }.
 * - `GET  /api/cover/<key>`    → sirve la portada.
 *
 * Propiedad: publicar exige (1) `txHash` = la tx exitosa de `arcade.register_game` para ese id,
 * que da el creador, y (2) una firma SEP-53 de ese creador sobre los metadatos. Editar exige
 * la firma del creador guardado. Moderar, la firma de un admin del contrato (`admins()`).
 */
import {
  Address,
  FeeBumpTransaction,
  Keypair,
  StrKey,
  TransactionBuilder,
  contract,
  rpc,
  scValToNative,
  type Operation,
} from "@stellar/stellar-sdk";
import { stellarConfig } from "@/lib/stellar";
import {
  GENRES,
  SIGNATURE_TTL_MS,
  normalizeMeta,
  signedMessage,
  type MetaInput,
  type SignedAction,
} from "@/lib/games/meta";
import {
  HttpError,
  gamesKv,
  handle as baseHandle,
  json,
  rateLimit,
  readJson,
} from "@/lib/server/runtime.server";

const PREFIX = "game:";
const REPORT_PREFIX = "report:";
const COVER_PREFIX = "cover:";
const COVER_MAX_BYTES = 1024 * 1024;
const COVER_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
/** Portadas subidas que ningún juego reclama se borran solas. */
const UNCLAIMED_COVER_TTL = 24 * 60 * 60;

/** Lo que se guarda en KV (y devuelve `GET /api/games`). */
export interface StoredGameMeta {
  id: string;
  title: string;
  genre: string;
  description: string;
  coverUrl: string | undefined;
  buildUrl: string | undefined;
  contractId: string | undefined;
  creator: string;
  txHash: string;
  createdAt: number;
  updatedAt?: number;
  hidden?: boolean;
  reports?: number;
}

const handle = (fn: () => Promise<unknown>) => baseHandle(fn, "Error interno al guardar el juego");

// ----- Validación -----------------------------------------------------------------

function text(s: string, field: string, max: number, required = false): string {
  if (required && !s) throw new HttpError(400, `${field} es obligatorio`);
  if (s.length > max) throw new HttpError(400, `${field} admite hasta ${max} caracteres`);
  return s;
}

const COVER_PATH = /^\/api\/cover\/[0-9a-f-]{36}$/;

/** Builds de ejemplo servidos por el propio hub (`web/public/demo`). */
const DEMO_PATH = /^\/demo\/[a-z0-9-]+\.html$/;

function url(s: string, field: string, allowCover = false): string | undefined {
  if (!s) return undefined;
  if (allowCover && COVER_PATH.test(s)) return s;
  if (!allowCover && DEMO_PATH.test(s)) return s;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new HttpError(400, `${field} no es una URL válida`);
  }
  if (u.protocol !== "https:" && u.protocol !== "ipfs:") {
    throw new HttpError(400, `${field} debe usar https:// o ipfs://`);
  }
  if (s.length > 500) throw new HttpError(400, `${field} es demasiado larga`);
  return u.toString();
}

function validate(m: MetaInput) {
  if (!/^[a-z0-9-]{1,64}$/.test(m.id)) throw new HttpError(400, "id inválido");
  if (!GENRES.includes(m.genre)) throw new HttpError(400, "Género inválido");
  if (m.contractId && !StrKey.isValidContract(m.contractId)) {
    throw new HttpError(400, "Contract ID debe ser un contrato Stellar válido (C...)");
  }
  return {
    title: text(m.title, "Nombre", 80, true),
    genre: m.genre,
    description: text(m.description, "Descripción", 1000),
    coverUrl: url(m.coverUrl, "URL de la portada", true),
    buildUrl: url(m.buildUrl, "URL del build"),
    contractId: m.contractId || undefined,
  };
}

// ----- Firmas SEP-53 ---------------------------------------------------------------

function decodeSignature(sig: unknown): Uint8Array {
  if (typeof sig !== "string" || sig.length > 200) throw new HttpError(400, "Firma inválida");
  if (/^[0-9a-f]{128}$/i.test(sig)) {
    return Uint8Array.from(sig.match(/../g)!.map((h) => parseInt(h, 16)));
  }
  try {
    return Uint8Array.from(atob(sig), (c) => c.charCodeAt(0));
  } catch {
    throw new HttpError(400, "Firma inválida");
  }
}

async function requireSignature(
  signer: string,
  action: SignedAction,
  gameId: string,
  body: Record<string, unknown>,
  meta?: MetaInput,
) {
  const timestamp = body["timestamp"];
  if (typeof timestamp !== "number" || typeof body["signature"] !== "string") {
    throw new HttpError(401, "Falta la firma de la wallet");
  }
  if (Math.abs(Date.now() - timestamp) > SIGNATURE_TTL_MS) {
    throw new HttpError(400, "La firma venció; inténtalo otra vez");
  }
  const message = await signedMessage(action, gameId, timestamp, meta);
  let ok = false;
  try {
    ok = Keypair.fromPublicKey(signer).verifyMessage(message, decodeSignature(body["signature"]));
  } catch {
    ok = false;
  }
  if (!ok) throw new HttpError(403, "La firma no corresponde a la wallet autorizada");
}

// ----- Lecturas on-chain ------------------------------------------------------------

/** Lee la tx de registro y devuelve el creador si registró `id` en el contrato arcade. */
async function registrationCreator(txHash: string, id: string): Promise<string> {
  const res = await new rpc.Server(stellarConfig.rpcUrl).getTransaction(txHash);
  if (res.status === rpc.Api.GetTransactionStatus.NOT_FOUND) {
    throw new HttpError(404, "La transacción de registro aún no aparece en la red");
  }
  if (res.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new HttpError(403, "La transacción de registro no fue exitosa");
  }
  let tx = TransactionBuilder.fromXDR(res.envelopeXdr, stellarConfig.networkPassphrase);
  if (tx instanceof FeeBumpTransaction) tx = tx.innerTransaction;
  const op = tx.operations[0];
  if (tx.operations.length !== 1 || op?.type !== "invokeHostFunction") {
    throw new HttpError(403, "La transacción no es un registro de juego");
  }
  const fn = (op as Operation.InvokeHostFunction).func;
  if (fn.type !== "hostFunctionTypeInvokeContract") {
    throw new HttpError(403, "La transacción no es un registro de juego");
  }
  const call = fn.invokeContract;
  const contractId = Address.fromScAddress(call.contractAddress).toString();
  if (
    contractId !== stellarConfig.arcadeContractId ||
    String(call.functionName) !== "register_game"
  ) {
    throw new HttpError(403, "La transacción no invocó arcade.register_game");
  }
  const [creator, registeredId] = call.args.map((a) => scValToNative(a)) as [string, string];
  if (registeredId !== id) throw new HttpError(403, "La transacción registró otro juego");
  return creator;
}

let adminsCache: { list: string[]; at: number } | undefined;
/**
 * Admins del contrato arcade: dueño primero y luego los adicionales (cache de 1 min). Si el
 * contrato aún no tiene `admins()` (versión anterior), usa solo `admin()`.
 */
async function contractAdmins(): Promise<string[]> {
  if (adminsCache && Date.now() - adminsCache.at < 60 * 1000) return adminsCache.list;
  const c = (await contract.Client.from({
    contractId: stellarConfig.arcadeContractId,
    rpcUrl: stellarConfig.rpcUrl,
    networkPassphrase: stellarConfig.networkPassphrase,
  })) as unknown as {
    admin: () => Promise<{ result: string }>;
    admins?: () => Promise<{ result: string[] }>;
  };
  const list = c.admins ? (await c.admins()).result : [(await c.admin()).result];
  adminsCache = { list, at: Date.now() };
  return list;
}

// ----- KV -------------------------------------------------------------------------

async function readStored(id: string): Promise<StoredGameMeta | null> {
  return gamesKv().get<StoredGameMeta>(PREFIX + id, "json");
}

/** Quita la caducidad de una portada subida cuando un juego la usa. */
async function claimCover(coverUrl: string | undefined) {
  if (!coverUrl || !COVER_PATH.test(coverUrl)) return;
  const key = COVER_PREFIX + coverUrl.split("/").pop()!;
  const { value, metadata } = await gamesKv().getWithMetadata<{ type: string }>(key, "arrayBuffer");
  if (!value) throw new HttpError(400, "La portada subida ya no existe; súbela de nuevo");
  await gamesKv().put(key, value, { metadata });
}

function requireContract() {
  if (!stellarConfig.arcadeContractId) throw new HttpError(503, "Falta VITE_ARCADE_CONTRACT_ID");
}

// ----- Handlers -------------------------------------------------------------------

/** Metadatos de un juego publicado (para el SSR de `/game/$id`), o `null`. */
export async function getStoredGame(id: string): Promise<StoredGameMeta | null> {
  if (!/^[a-z0-9-]{1,64}$/.test(id)) return null;
  return gamesKv().get<StoredGameMeta>(PREFIX + id, "json");
}

export function handleList(): Promise<Response> {
  return handle(async () => {
    const ns = gamesKv();
    const keys: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await ns.list({ prefix: PREFIX, ...(cursor ? { cursor } : {}) });
      keys.push(...page.keys.map((k) => k.name));
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor && keys.length < 500);
    const games = (await Promise.all(keys.map((k) => ns.get<StoredGameMeta>(k, "json"))))
      .filter((g): g is StoredGameMeta => g !== null)
      .sort((a, b) => b.createdAt - a.createdAt);
    let admins: string[] = [];
    try {
      admins = stellarConfig.arcadeContractId ? await contractAdmins() : [];
    } catch (e) {
      console.warn("No se pudieron leer los admins del contrato", e);
    }
    return json({ games, admin: admins[0], admins }, 200, "public, max-age=10");
  });
}

export function handleCreate(request: Request): Promise<Response> {
  return handle(async () => {
    requireContract();
    await rateLimit(request, "games");
    const body = await readJson(request);
    const meta = normalizeMeta((body["meta"] ?? {}) as Record<string, unknown>);
    const txHash = typeof body["txHash"] === "string" ? body["txHash"].trim() : "";
    if (!/^[0-9a-f]{64}$/i.test(txHash)) throw new HttpError(400, "txHash inválido");
    const fields = validate(meta);

    if (await readStored(meta.id)) {
      throw new HttpError(409, "Este juego ya tiene metadatos; edítalos en su página");
    }
    const creator = await registrationCreator(txHash, meta.id);
    await requireSignature(creator, "publish", meta.id, body, meta);
    await claimCover(fields.coverUrl);

    const stored: StoredGameMeta = {
      id: meta.id,
      ...fields,
      creator,
      txHash: txHash.toLowerCase(),
      createdAt: Date.now(),
    };
    await gamesKv().put(PREFIX + meta.id, JSON.stringify(stored));
    return json({ game: stored }, 201);
  });
}

export function handleUpdate(request: Request): Promise<Response> {
  return handle(async () => {
    await rateLimit(request, "games");
    const body = await readJson(request);
    const meta = normalizeMeta((body["meta"] ?? {}) as Record<string, unknown>);
    const fields = validate(meta);
    const current = await readStored(meta.id);
    if (!current) throw new HttpError(404, "Juego no encontrado");
    await requireSignature(current.creator, "edit", meta.id, body, meta);
    await claimCover(fields.coverUrl);
    const stored: StoredGameMeta = { ...current, ...fields, updatedAt: Date.now() };
    await gamesKv().put(PREFIX + meta.id, JSON.stringify(stored));
    return { game: stored };
  });
}

export function handleModerate(request: Request): Promise<Response> {
  return handle(async () => {
    requireContract();
    await rateLimit(request, "games");
    const body = await readJson(request);
    const id = typeof body["id"] === "string" ? body["id"] : "";
    const action = body["action"];
    if (action !== "hide" && action !== "unhide") throw new HttpError(400, "Acción inválida");
    const current = await readStored(id);
    if (!current) throw new HttpError(404, "Juego no encontrado");
    const signer = typeof body["signer"] === "string" ? body["signer"] : "";
    if (!(await contractAdmins()).includes(signer)) {
      throw new HttpError(403, "Solo un admin del contrato puede moderar");
    }
    await requireSignature(signer, action, id, body);
    const stored: StoredGameMeta = { ...current, hidden: action === "hide" };
    if (action === "unhide") stored.reports = 0;
    await gamesKv().put(PREFIX + id, JSON.stringify(stored));
    return { game: stored };
  });
}

export function handleReport(request: Request): Promise<Response> {
  return handle(async () => {
    await rateLimit(request, "report");
    const body = await readJson(request);
    const id = typeof body["id"] === "string" ? body["id"] : "";
    const current = await readStored(id);
    if (!current) throw new HttpError(404, "Juego no encontrado");
    // Un reporte por IP y juego al día (además del rate limit).
    const ip = request.headers.get("cf-connecting-ip") ?? "local";
    const mark = `${REPORT_PREFIX}${id}:${ip}`;
    if (await gamesKv().get(mark)) return { ok: true, reports: current.reports ?? 0 };
    await gamesKv().put(mark, "1", { expirationTtl: 24 * 60 * 60 });
    const stored = { ...current, reports: (current.reports ?? 0) + 1 };
    await gamesKv().put(PREFIX + id, JSON.stringify(stored));
    return { ok: true, reports: stored.reports };
  });
}

export function handleCoverUpload(request: Request): Promise<Response> {
  return handle(async () => {
    await rateLimit(request, "covers");
    const type = (request.headers.get("content-type") ?? "").split(";")[0]!.trim();
    if (!COVER_TYPES.includes(type)) {
      throw new HttpError(415, "La portada debe ser PNG, JPG, WebP o GIF");
    }
    const declared = Number(request.headers.get("content-length") ?? "0");
    if (declared > COVER_MAX_BYTES) throw new HttpError(413, "La portada debe pesar hasta 1 MB");
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength === 0) throw new HttpError(400, "Archivo vacío");
    if (bytes.byteLength > COVER_MAX_BYTES) {
      throw new HttpError(413, "La portada debe pesar hasta 1 MB");
    }
    const key = crypto.randomUUID();
    await gamesKv().put(COVER_PREFIX + key, bytes, {
      expirationTtl: UNCLAIMED_COVER_TTL,
      metadata: { type },
    });
    return json({ url: `/api/cover/${key}` }, 201);
  });
}

export async function handleCoverGet(key: string): Promise<Response> {
  if (!/^[0-9a-f-]{36}$/.test(key)) return new Response("Not found", { status: 404 });
  const { value, metadata } = await gamesKv().getWithMetadata<{ type: string }>(
    COVER_PREFIX + key,
    "arrayBuffer",
  );
  if (!value) return new Response("Not found", { status: 404 });
  return new Response(value, {
    headers: {
      "content-type": metadata?.type ?? "application/octet-stream",
      "cache-control": "public, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
    },
  });
}
