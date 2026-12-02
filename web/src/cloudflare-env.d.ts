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
  put(key: string, value: string): Promise<void>;
  list(options?: { prefix?: string; cursor?: string }): Promise<KVNamespaceListResult>;
}

declare module "cloudflare:workers" {
  export const env: Record<string, unknown>;
}
