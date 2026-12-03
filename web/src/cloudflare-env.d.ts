// Tipos mínimos del runtime de Workers que usa el servidor (sin @cloudflare/workers-types,
// que choca con los tipos DOM del cliente). Bindings en wrangler.jsonc.

interface KVNamespaceListResult {
  keys: { name: string }[];
  list_complete: boolean;
  cursor?: string;
}

interface KVNamespace {
  get(key: string): Promise<string | null>;
  get<T>(key: string, type: "json"): Promise<T | null>;
  get(key: string, type: "arrayBuffer"): Promise<ArrayBuffer | null>;
  getWithMetadata<M>(
    key: string,
    type: "arrayBuffer",
  ): Promise<{ value: ArrayBuffer | null; metadata: M | null }>;
  put(
    key: string,
    value: string | ArrayBuffer | ArrayBufferView,
    options?: { expirationTtl?: number; metadata?: unknown },
  ): Promise<void>;
  delete(key: string): Promise<void>;
  list(options?: { prefix?: string; cursor?: string }): Promise<KVNamespaceListResult>;
}

/** Binding de Rate Limiting de Workers (`ratelimits` en wrangler.jsonc). */
interface RateLimit {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

declare module "cloudflare:workers" {
  export const env: Record<string, unknown>;
}
