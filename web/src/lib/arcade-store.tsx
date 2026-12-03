import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import lumen from "@/assets/lumen-runner.jpg";
import tactics from "@/assets/soroban-tactics.jpg";
import friendbot from "@/assets/friendbot-frenzy.jpg";
import anchor from "@/assets/anchor-wars.jpg";
import chess from "@/assets/horizon-chess.jpg";
import { type WalletInfo } from "@/services/stellarAdapter";
import { fromStroops, readGame, readLeaderboard, readSeason } from "@/services/arcadeContract";
import { isOnchainEnabled } from "@/lib/stellar";
import { listPublishedGames, type StoredGameMeta } from "@/services/gamesApi";

export const CATEGORIES = [
  "Todos",
  "Turn-Based",
  "Arcade",
  "Multiplayer",
  "Free-to-Play",
  "Micro-pay",
] as const;
export type Category = (typeof CATEGORIES)[number];

/** Una posición del leaderboard on-chain. */
export interface LeaderEntry {
  player: string;
  score: number;
  /** Ledger en que se logró. */
  ledger: number;
}

/** Estado del juego en el contrato `arcade`. */
export interface OnchainState {
  creator: string;
  feeXlm: number;
  plays: number;
  tipsXlm: number;
  /** Si existe, los puntajes necesitan la co-firma de esta cuenta. */
  verifier: string | undefined;
  leaderboard: LeaderEntry[];
  /** Temporada del leaderboard (sube cuando el admin lo reinicia). */
  season: number;
}

/** Metadatos del catálogo (no viven on-chain). */
export interface GameMeta {
  id: string;
  title: string;
  genre: string;
  /** Etiquetas de género; Free-to-Play / Micro-pay se deducen de la tarifa on-chain. */
  tags: string[];
  cover: string;
  description: string;
  controls: string[];
  buildUrl?: string | undefined;
  /** Contrato Soroban propio del juego (opcional, lo indica el creador). */
  contractId?: string | undefined;
  /** Solo juegos publicados por la comunidad (metadatos en KV). */
  community?: { creator: string; hidden: boolean; reports: number; coverUrl: string } | undefined;
}

export interface Game extends GameMeta {
  /**
   * `undefined` = cargando, `null` = no registrado en el contrato (o contrato sin configurar),
   * `"error"` = no se pudo leer la red.
   */
  chain: OnchainState | null | "error" | undefined;
}

/** Catálogo curado: juegos registrados en el contrato de testnet (ver contracts/README.md). */
const CATALOG: GameMeta[] = [
  {
    id: "lumen-runner",
    title: "Lumen Runner",
    genre: "Arcade",
    tags: ["Arcade"],
    cover: lumen,
    description:
      "Corre por los tejados de Testnet City recolectando lumens antes de que el Friendbot se quede sin fondos. Cada récord se ancla on-chain.",
    controls: ["← → mover", "Espacio saltar", "Shift dash"],
  },
  {
    id: "soroban-tactics",
    title: "Soroban Tactics",
    genre: "Turn-Based",
    tags: ["Turn-Based"],
    cover: tactics,
    description:
      "Táctica por turnos: defiende la red de 5 oleadas de bugs con un Validador, un Oráculo y un Scout. Cada acción queda en un replay que el hub verifica antes de firmar tu puntaje.",
    controls: [
      "Click seleccionar unidad",
      "Click celda dorada mover / roja atacar",
      "E terminar turno",
    ],
  },
  {
    id: "friendbot-frenzy",
    title: "Friendbot Frenzy",
    genre: "Arcade",
    tags: ["Arcade", "Multiplayer"],
    cover: friendbot,
    description:
      "Los Friendbots se volvieron locos y llueven 10,000 XLM de testnet. Atrapa todos los que puedas sin tocar las transacciones fallidas.",
    controls: ["Mouse o ← → mover cesta", "Click o Espacio power-up ×2"],
  },
  {
    id: "anchor-wars",
    title: "Anchor Wars",
    genre: "Multiplayer",
    tags: ["Arcade", "Multiplayer"],
    cover: anchor,
    description:
      "Arena espacial: pilota la nave de tu anchor y defiende sus rutas de pago de los piratas de anchors rivales durante 60 s. Compite con otros pilotos en el leaderboard on-chain.",
    controls: ["WASD / flechas pilotar", "Mouse apuntar · Click o Espacio disparar", "Q escudo"],
  },
  {
    id: "horizon-chess",
    title: "Horizon Chess",
    genre: "Turn-Based",
    tags: ["Turn-Based", "Multiplayer"],
    cover: chess,
    description:
      "Ajedrez holográfico sobre el horizonte de Stellar contra la IA del hub. Gana rápido para sumar más; el hub reproduce tus jugadas antes de firmar tu puntaje.",
    controls: ["Click pieza y luego destino", "R rendirse", "D ofrecer tablas"],
  },
];

/** Metadatos del catálogo curado (para el `<head>` de cada juego, también en SSR). */
export const catalogMeta = (id: string): GameMeta | undefined => CATALOG.find((m) => m.id === id);

/** Metadatos guardados en KV (`/api/games`) → forma del catálogo. */
export const fromStored = (m: StoredGameMeta): GameMeta => ({
  id: m.id,
  title: m.title,
  genre: m.genre,
  tags: [m.genre],
  cover: m.coverUrl ?? lumen,
  description: m.description,
  controls: [],
  buildUrl: m.buildUrl,
  contractId: m.contractId,
  community: {
    creator: m.creator,
    hidden: m.hidden ?? false,
    reports: m.reports ?? 0,
    coverUrl: m.coverUrl ?? "",
  },
});

/** Lee del contrato el estado de un juego y su leaderboard. */
export async function loadOnchainState(id: string): Promise<OnchainState | null> {
  if (!isOnchainEnabled()) return null;
  const [g, board, season] = await Promise.all([readGame(id), readLeaderboard(id), readSeason(id)]);
  if (!g) return null;
  return {
    creator: g.creator,
    feeXlm: fromStroops(g.fee),
    plays: Number(g.plays),
    tipsXlm: fromStroops(g.tips),
    verifier: g.verifier ?? undefined,
    leaderboard: board.map((e) => ({ player: e.player, score: Number(e.score), ledger: e.ledger })),
    season,
  };
}

export const onchain = (g: Game): OnchainState | undefined =>
  g.chain && g.chain !== "error" ? g.chain : undefined;

export function matchesCategory(g: Game, cat: Category): boolean {
  if (cat === "Todos") return true;
  const state = onchain(g);
  if (cat === "Free-to-Play") return state?.feeXlm === 0;
  if (cat === "Micro-pay") return (state?.feeXlm ?? 0) > 0;
  return g.tags.includes(cat);
}

interface Ctx {
  /** Juegos visibles (los ocultos por moderación solo los ve el admin). */
  games: Game[];
  /** Admins del contrato arcade (moderan juegos y reinician leaderboards). */
  admins: string[];
  /** La wallet conectada es admin. */
  isAdmin: boolean;
  wallet: WalletInfo | null;
  setWallet: (w: WalletInfo | null) => void;
  /** Agrega (o reemplaza) un juego en la lista y lee su estado on-chain. */
  addGame: (meta: GameMeta) => void;
  /** Vuelve a leer del contrato el estado de un juego. */
  refreshGame: (id: string) => Promise<void>;
  uploadOpen: boolean;
  setUploadOpen: (v: boolean) => void;
}

// Keep one context instance across hot reloads so the provider and consumers always match.
const g = globalThis as { __arcadeCtx?: React.Context<Ctx | null> };
const ArcadeContext = g.__arcadeCtx ?? (g.__arcadeCtx = createContext<Ctx | null>(null));

export function ArcadeProvider({ children }: { children: ReactNode }) {
  // El estado on-chain arranca en `undefined` (cargando) en SSR y cliente: sin desajustes de hidratación.
  const [games, setGames] = useState<Game[]>(() =>
    CATALOG.map((m) => ({ ...m, chain: undefined })),
  );
  const [wallet, setWallet] = useState<WalletInfo | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [admins, setAdmins] = useState<string[]>([]);

  const setChain = useCallback((id: string, chain: Game["chain"]) => {
    setGames((p) => p.map((x) => (x.id === id ? { ...x, chain } : x)));
  }, []);

  const refreshGame = useCallback(
    async (id: string) => {
      try {
        setChain(id, await loadOnchainState(id));
      } catch (e) {
        console.warn(`No se pudo leer ${id} del contrato arcade`, e);
        setChain(id, "error");
      }
    },
    [setChain],
  );

  const addGame = useCallback(
    (meta: GameMeta) => {
      setGames((p) =>
        p.some((x) => x.id === meta.id)
          ? p.map((x) => (x.id === meta.id ? { ...meta, chain: x.chain } : x))
          : [{ ...meta, chain: undefined }, ...p],
      );
      void refreshGame(meta.id);
    },
    [refreshGame],
  );

  useEffect(() => {
    CATALOG.forEach((m) => void refreshGame(m.id));
    // Juegos publicados por la comunidad (metadatos en Cloudflare KV).
    listPublishedGames()
      .then(({ games: stored, admin, admins }) => {
        setAdmins(admins ?? (admin ? [admin] : []));
        const known = new Set(CATALOG.map((m) => m.id));
        stored
          .filter((m) => !known.has(m.id))
          .reverse()
          .forEach((m) => addGame(fromStored(m)));
      })
      .catch((e: unknown) => console.warn("No se pudieron leer los juegos publicados", e));
  }, [refreshGame, addGame]);

  const isAdmin = !!wallet && admins.includes(wallet.address);
  const visible = useMemo(
    () => (isAdmin ? games : games.filter((g) => !g.community?.hidden)),
    [games, isAdmin],
  );
  const value = useMemo(
    () => ({
      games: visible,
      admins,
      isAdmin,
      wallet,
      setWallet,
      addGame,
      refreshGame,
      uploadOpen,
      setUploadOpen,
    }),
    [visible, admins, isAdmin, wallet, addGame, refreshGame, uploadOpen],
  );
  return <ArcadeContext.Provider value={value}>{children}</ArcadeContext.Provider>;
}

export function useArcade() {
  const c = useContext(ArcadeContext);
  if (!c) throw new Error("useArcade must be inside ArcadeProvider");
  return c;
}

export const formatFee = (fee: number | undefined) =>
  fee === undefined ? "—" : fee === 0 ? "Free" : `${fee} XLM`;
