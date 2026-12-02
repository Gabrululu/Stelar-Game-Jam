/** Cliente de `/api/games`: metadatos de juegos publicados, guardados en Cloudflare KV. */
import type { StoredGameMeta } from "@/lib/games/games.server";

export type { StoredGameMeta };

export interface NewGameMeta {
  id: string;
  title: string;
  genre: string;
  description: string;
  coverUrl: string;
  buildUrl: string;
  contractId: string;
}

async function parse<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `El servidor respondió ${res.status}`);
  return body;
}

export async function listPublishedGames(): Promise<StoredGameMeta[]> {
  const { games } = await parse<{ games: StoredGameMeta[] }>(await fetch("/api/games"));
  return games;
}

/**
 * Guarda los metadatos. `txHash` es la transacción de `register_game`: el servidor la lee de
 * la red para comprobar que registró este id. Reintenta mientras el RPC aún no la indexa.
 */
export async function savePublishedGame(
  meta: NewGameMeta,
  txHash: string,
): Promise<StoredGameMeta> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch("/api/games", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ meta, txHash }),
    });
    if (res.status === 404 && attempt < 5) {
      await new Promise((r) => setTimeout(r, 2000));
      continue;
    }
    return (await parse<{ game: StoredGameMeta }>(res)).game;
  }
}
