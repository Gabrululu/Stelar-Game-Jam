import { createServerFn } from "@tanstack/react-start";
import type { StoredGameMeta } from "./games.server";

/**
 * Lee de KV los metadatos de un juego publicado por la comunidad. Corre en el servidor
 * (también cuando el cliente navega), así el SSR y las meta OG ya traen el juego.
 */
export const fetchStoredGame = createServerFn({ method: "GET" })
  .inputValidator((id: string) => id)
  .handler(async ({ data }): Promise<StoredGameMeta | null> => {
    const { getStoredGame } = await import("./games.server");
    try {
      return await getStoredGame(data);
    } catch (e) {
      console.warn("No se pudo leer el juego de KV", e);
      return null;
    }
  });
