/**
 * Utilidades compartidas de las rutas `/api/*` (solo servidor, runtime de Workers):
 * errores HTTP, respuestas JSON, bindings de Cloudflare y rate limiting.
 */
import { env } from "cloudflare:workers";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const json = (body: unknown, status = 200, cache = "no-store") =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": cache },
  });

/** Ejecuta un handler y convierte `HttpError` (y errores inesperados) en respuestas JSON. */
export async function handle(
  fn: () => Promise<Response | unknown>,
  fallback = "Error interno",
): Promise<Response> {
  try {
    const out = await fn();
    return out instanceof Response ? out : json(out);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: fallback }, 500);
  }
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const body = (await request.json()) as unknown;
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
    return body as Record<string, unknown>;
  } catch {
    throw new HttpError(400, "Cuerpo JSON inválido");
  }
}

interface Bindings {
  GAMES?: KVNamespace;
  API_LIMITER?: RateLimit;
}
const bindings = () => env as Bindings;

export function gamesKv(): KVNamespace {
  const ns = bindings().GAMES;
  if (!ns) throw new HttpError(503, "Falta el binding KV `GAMES` (ver wrangler.jsonc)");
  return ns;
}

/**
 * Rate limit por IP y "cubo" (p. ej. `score`, `games`). Sin el binding (tests, otros runtimes)
 * no limita. Lanza 429 si se excede.
 */
export async function rateLimit(request: Request, bucket: string): Promise<void> {
  const limiter = bindings().API_LIMITER;
  if (!limiter) return;
  const ip = request.headers.get("cf-connecting-ip") ?? "local";
  const { success } = await limiter.limit({ key: `${bucket}:${ip}` });
  if (!success) throw new HttpError(429, "Demasiadas solicitudes; espera un minuto");
}
