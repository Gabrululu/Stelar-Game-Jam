/**
 * Formato compartido (cliente y servidor) de los mensajes que firma la wallet (SEP-53) para
 * publicar, editar o moderar metadatos de juegos.
 */

export const GENRES = ["Turn-Based", "Arcade", "Multiplayer", "Free-to-Play", "Micro-pay"];

/** Campos editables de un juego publicado. */
export interface MetaInput {
  id: string;
  title: string;
  genre: string;
  description: string;
  coverUrl: string;
  buildUrl: string;
  contractId: string;
}

export type SignedAction = "publish" | "edit" | "hide" | "unhide";

/** Una firma vale 10 minutos. */
export const SIGNATURE_TTL_MS = 10 * 60 * 1000;

const FIELDS: (keyof MetaInput)[] = [
  "id",
  "title",
  "genre",
  "description",
  "coverUrl",
  "buildUrl",
  "contractId",
];

/** Normaliza (recorta espacios) para que cliente y servidor firmen/verifiquen lo mismo. */
export function normalizeMeta(m: Partial<Record<keyof MetaInput, unknown>>): MetaInput {
  const out = {} as MetaInput;
  for (const k of FIELDS) out[k] = typeof m[k] === "string" ? (m[k] as string).trim() : "";
  return out;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const metaDigest = (m: MetaInput) => sha256Hex(JSON.stringify(FIELDS.map((k) => m[k])));

/** Texto exacto que firma la wallet. */
export async function signedMessage(
  action: SignedAction,
  gameId: string,
  timestamp: number,
  meta?: MetaInput,
): Promise<string> {
  const lines = ["Stellar Arcade Hub", `action: ${action}`, `game: ${gameId}`];
  if (meta) lines.push(`meta: ${await metaDigest(meta)}`);
  lines.push(`timestamp: ${timestamp}`);
  return lines.join("\n");
}
