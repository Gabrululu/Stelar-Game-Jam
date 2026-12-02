/**
 * Metadatos de juegos publicados desde la UI (título, descripción, portada, build…), en
 * Cloudflare KV (binding `GAMES`). El estado económico sigue viviendo en el contrato `arcade`.
 *
 * - `GET  /api/games`            → lista de metadatos guardados.
 * - `POST /api/games` { meta, txHash } → guarda los metadatos de un juego recién registrado.
 *
 * Prueba de propiedad: `txHash` debe ser la transacción exitosa que invocó
 * `arcade.register_game(creator, id, …)` para ese mismo `id`. Como el contrato rechaza ids
 * repetidos, esa transacción es única. La primera escritura gana y no se puede sobrescribir
 * (editar exigiría una firma del creador; ver AGENTS.md).
 */
import { env } from "cloudflare:workers";
import {
  Address,
  FeeBumpTransaction,
  StrKey,
  TransactionBuilder,
  rpc,
  scValToNative,
  type Operation,
} from "@stellar/stellar-sdk";
import { stellarConfig } from "@/lib/stellar";

const PREFIX = "game:";
const GENRES = ["Turn-Based", "Arcade", "Multiplayer", "Free-to-Play", "Micro-pay"];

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
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const json = (body: unknown, status = 200, cache = "no-store") =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": cache },
  });

async function handle(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: "Error interno al guardar el juego" }, 500);
  }
}

function kv(): KVNamespace {
  const ns = (env as { GAMES?: KVNamespace }).GAMES;
  if (!ns) throw new HttpError(503, "Falta el binding KV `GAMES` (ver wrangler.jsonc)");
  return ns;
}

// ----- Validación de campos --------------------------------------------------------

function text(v: unknown, field: string, max: number, required = false): string {
  if (v === undefined || v === null || v === "") {
    if (required) throw new HttpError(400, `${field} es obligatorio`);
    return "";
  }
  if (typeof v !== "string") throw new HttpError(400, `${field} inválido`);
  const s = v.trim();
  if (s.length > max) throw new HttpError(400, `${field} admite hasta ${max} caracteres`);
  if (required && !s) throw new HttpError(400, `${field} es obligatorio`);
  return s;
}

function url(v: unknown, field: string): string | undefined {
  const s = text(v, field, 500);
  if (!s) return undefined;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new HttpError(400, `${field} no es una URL válida`);
  }
  if (u.protocol !== "https:" && u.protocol !== "ipfs:") {
    throw new HttpError(400, `${field} debe usar https:// o ipfs://`);
  }
  return u.toString();
}

// ----- Prueba on-chain --------------------------------------------------------------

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

// ----- Handlers -------------------------------------------------------------------

export function handleList(): Promise<Response> {
  return handle(async () => {
    const ns = kv();
    const ids: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await ns.list({ prefix: PREFIX, ...(cursor ? { cursor } : {}) });
      ids.push(...page.keys.map((k) => k.name));
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor && ids.length < 500);
    const games = (await Promise.all(ids.map((k) => ns.get<StoredGameMeta>(k, "json"))))
      .filter((g): g is StoredGameMeta => g !== null)
      .sort((a, b) => b.createdAt - a.createdAt);
    return json({ games }, 200, "public, max-age=15");
  });
}

export function handleCreate(request: Request): Promise<Response> {
  return handle(async () => {
    if (!stellarConfig.arcadeContractId) throw new HttpError(503, "Falta VITE_ARCADE_CONTRACT_ID");
    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      throw new HttpError(400, "Cuerpo JSON inválido");
    }
    const meta = (body["meta"] ?? {}) as Record<string, unknown>;
    const txHash = text(body["txHash"], "txHash", 64, true);
    if (!/^[0-9a-f]{64}$/i.test(txHash)) throw new HttpError(400, "txHash inválido");

    const id = text(meta["id"], "id", 64, true);
    if (!/^[a-z0-9-]+$/.test(id)) throw new HttpError(400, "id inválido");
    const genre = text(meta["genre"], "Género", 32, true);
    if (!GENRES.includes(genre)) throw new HttpError(400, "Género inválido");
    const contractId = text(meta["contractId"], "Contract ID", 56) || undefined;
    if (contractId && !StrKey.isValidContract(contractId)) {
      throw new HttpError(400, "Contract ID debe ser un contrato Stellar válido (C...)");
    }

    const ns = kv();
    const key = PREFIX + id;
    if (await ns.get(key)) throw new HttpError(409, "Este juego ya tiene metadatos guardados");

    const stored: StoredGameMeta = {
      id,
      title: text(meta["title"], "Nombre", 80, true),
      genre,
      description: text(meta["description"], "Descripción", 1000),
      coverUrl: url(meta["coverUrl"], "URL de la portada"),
      buildUrl: url(meta["buildUrl"], "URL del build"),
      contractId,
      creator: await registrationCreator(txHash, id),
      txHash: txHash.toLowerCase(),
      createdAt: Date.now(),
    };
    await ns.put(key, JSON.stringify(stored));
    return json({ game: stored }, 201);
  });
}
