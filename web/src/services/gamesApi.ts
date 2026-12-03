/**
 * Cliente de `/api/games`, `/api/moderate`, `/api/report` y `/api/covers`: metadatos de juegos
 * publicados (Cloudflare KV). Publicar, editar y moderar piden una firma SEP-53 de la wallet.
 */
import type { StoredGameMeta } from "@/lib/games/games.server";
import { normalizeMeta, signedMessage, type MetaInput, type SignedAction } from "@/lib/games/meta";
import { stellarConfig } from "@/lib/stellar";
import { loadKit } from "./walletKit";

export type { StoredGameMeta, MetaInput };

async function parse<T>(res: Response): Promise<T> {
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `El servidor respondió ${res.status}`);
  return body;
}

const send = (path: string, method: string, body: unknown) =>
  fetch(path, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

/** Firma un mensaje SEP-53 con la wallet conectada → { signature, timestamp }. */
async function signWithWallet(
  address: string,
  action: SignedAction,
  gameId: string,
  meta?: MetaInput,
): Promise<{ signature: string; timestamp: number }> {
  const timestamp = Date.now();
  const message = await signedMessage(action, gameId, timestamp, meta);
  const kit = await loadKit();
  try {
    const { signedMessage: signature } = await kit.signMessage(message, {
      address,
      networkPassphrase: stellarConfig.networkPassphrase,
    });
    return { signature, timestamp };
  } catch (e) {
    const msg = (e as Error)?.message ?? String(e);
    if (/reject|declin|cancel/i.test(msg)) throw new Error("Firma cancelada en la wallet");
    throw new Error(`Tu wallet no pudo firmar el mensaje (SEP-53): ${msg}`);
  }
}

export async function listPublishedGames(): Promise<{
  games: StoredGameMeta[];
  admin: string | undefined;
  /** Dueño + admins adicionales del contrato. */
  admins?: string[];
}> {
  return parse(await fetch("/api/games"));
}

/**
 * Guarda los metadatos de un juego recién registrado. `txHash` es la transacción de
 * `register_game`; la wallet del creador firma los metadatos. Reintenta mientras el RPC aún
 * no indexa la tx.
 */
export async function savePublishedGame(
  creator: string,
  input: MetaInput,
  txHash: string,
): Promise<StoredGameMeta> {
  const meta = normalizeMeta(input);
  const signed = await signWithWallet(creator, "publish", meta.id, meta);
  for (let attempt = 0; ; attempt++) {
    const res = await send("/api/games", "POST", { meta, txHash, ...signed });
    if (res.status === 404 && attempt < 5) {
      await new Promise((r) => setTimeout(r, 2000));
      continue;
    }
    return (await parse<{ game: StoredGameMeta }>(res)).game;
  }
}

/** Edita metadatos (firma el creador). */
export async function updatePublishedGame(
  creator: string,
  input: MetaInput,
): Promise<StoredGameMeta> {
  const meta = normalizeMeta(input);
  const signed = await signWithWallet(creator, "edit", meta.id, meta);
  return (
    await parse<{ game: StoredGameMeta }>(await send("/api/games", "PUT", { meta, ...signed }))
  ).game;
}

/** Oculta o vuelve a mostrar un juego (firma un admin del contrato). */
export async function moderateGame(
  signer: string,
  id: string,
  action: "hide" | "unhide",
): Promise<StoredGameMeta> {
  const signed = await signWithWallet(signer, action, id);
  return (
    await parse<{ game: StoredGameMeta }>(
      await send("/api/moderate", "POST", { id, action, signer, ...signed }),
    )
  ).game;
}

export async function reportGame(id: string): Promise<number> {
  return (await parse<{ reports: number }>(await send("/api/report", "POST", { id }))).reports;
}

/** Sube una portada (≤ 1 MB) y devuelve su URL relativa. */
export async function uploadCover(file: File): Promise<string> {
  if (file.size > 1024 * 1024) throw new Error("La portada debe pesar hasta 1 MB");
  const res = await fetch("/api/covers", {
    method: "POST",
    headers: { "content-type": file.type },
    body: file,
  });
  return (await parse<{ url: string }>(res)).url;
}

let verifierPromise: Promise<string | undefined> | undefined;
/** Dirección del verifier del hub (para registrar juegos con anti-trampa por defecto). */
export function hubVerifier(): Promise<string | undefined> {
  verifierPromise ??= fetch("/api/score/session")
    .then((r) => parse<{ verifier: string }>(r))
    .then((r) => r.verifier)
    .catch(() => {
      verifierPromise = undefined;
      return undefined;
    });
  return verifierPromise;
}
