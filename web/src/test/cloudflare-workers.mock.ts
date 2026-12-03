/** Sustituto de `cloudflare:workers` en vitest: KV en memoria y sin rate limit. */
class MemoryKV {
  data = new Map<string, { value: string | ArrayBuffer; metadata: unknown }>();
  async get(key: string, type?: "json" | "arrayBuffer") {
    const v = this.data.get(key)?.value;
    if (v === undefined) return null;
    if (type === "json") return JSON.parse(v as string);
    return v;
  }
  async getWithMetadata(key: string) {
    const e = this.data.get(key);
    return { value: e?.value ?? null, metadata: e?.metadata ?? null };
  }
  async put(key: string, value: string | ArrayBuffer, options?: { metadata?: unknown }) {
    this.data.set(key, { value, metadata: options?.metadata });
  }
  async delete(key: string) {
    this.data.delete(key);
  }
  async list({ prefix = "" }: { prefix?: string } = {}) {
    return {
      keys: [...this.data.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })),
      list_complete: true,
    };
  }
}

export const env: Record<string, unknown> = { GAMES: new MemoryKV() };
