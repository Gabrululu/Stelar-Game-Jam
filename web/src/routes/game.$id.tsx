import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import {
  ArrowLeft,
  Coins,
  ExternalLink,
  Eye,
  EyeOff,
  Flag,
  Loader2,
  Pencil,
  RotateCcw,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { hasReplay } from "@/games/replay";
import { catalogMeta, fromStored, onchain, useArcade, type Game } from "@/lib/arcade-store";
import { fetchStoredGame } from "@/lib/games/games.functions";
import { OG_IMAGE, SITE_NAME, SITE_URL } from "@/lib/site";
import { GlowBadge } from "@/components/arcade/GameCard";
import { EditGameDialog } from "@/components/arcade/UploadGameDialog";
import { IframePlayer } from "@/components/arcade/play/IframePlayer";
import { FriendbotFrenzyPlayer } from "@/components/arcade/play/FriendbotFrenzyPlayer";
import { SorobanTacticsPlayer } from "@/components/arcade/play/SorobanTacticsPlayer";
import { AnchorWarsPlayer } from "@/components/arcade/play/AnchorWarsPlayer";
import { HorizonChessPlayer } from "@/components/arcade/play/HorizonChessPlayer";
import { LumenRunnerPlayer } from "@/components/arcade/play/LumenRunnerPlayer";
import { TestPlayer } from "@/components/arcade/play/TestPlayer";
import { EXPLORER_TX, resetLeaderboard, tipGame, truncateAddress } from "@/services/stellarAdapter";
import { moderateGame, reportGame } from "@/services/gamesApi";
import { accountUrl, isOnchainEnabled, stellarConfig } from "@/lib/stellar";

/** Juegos de tablero: en móvil el panel va debajo, así que el reproductor es más alto. */
const BOARD_GAMES = new Set(["soroban-tactics", "horizon-chess"]);

export const Route = createFileRoute("/game/$id")({
  // Juegos de la comunidad: sus metadatos viven en KV, así que se leen en el servidor
  // para que el SSR no muestre "Juego no encontrado" y el OG tenga título y portada.
  loader: async ({ params }) => ({
    stored: catalogMeta(params.id)
      ? null
      : await fetchStoredGame({ data: params.id }).catch(() => null),
  }),
  head: ({ params, loaderData }) => {
    const stored = loaderData?.stored;
    const meta =
      catalogMeta(params.id) ?? (stored && !stored.hidden ? fromStored(stored) : undefined);
    const title = meta ? `${meta.title} — ${SITE_NAME}` : `Juego — ${SITE_NAME}`;
    const description =
      meta?.description ??
      "Juega, compite en el leaderboard on-chain y da propinas en XLM de Testnet.";
    // Un juego de la comunidad sin portada usa la imagen general del sitio.
    const cover = meta?.community ? meta.community.coverUrl : meta?.cover;
    const image = cover ? new URL(cover, SITE_URL).toString() : OG_IMAGE;
    return {
      meta: [
        { title },
        { name: "description", content: description },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        { property: "og:url", content: `${SITE_URL}/game/${params.id}` },
        { property: "og:image", content: image },
        { name: "twitter:title", content: title },
        { name: "twitter:description", content: description },
        { name: "twitter:image", content: image },
      ],
    };
  },
  component: GamePage,
});

function GamePage() {
  const { id } = Route.useParams();
  const { stored } = Route.useLoaderData();
  const { games, wallet, setWallet, refreshGame, isAdmin, addGame } = useArcade();
  // Mientras el catálogo aún no trae los juegos de KV, se usa lo que leyó el loader.
  const game: Game | undefined =
    games.find((g) => g.id === id) ??
    (stored && (!stored.hidden || isAdmin)
      ? { ...fromStored(stored), chain: undefined }
      : undefined);
  const [tipOpen, setTipOpen] = useState(false);
  const [amount, setAmount] = useState("5");
  const [busy, setBusy] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [moderating, setModerating] = useState(false);

  // Datos frescos al abrir la página (el catálogo puede haberse cargado hace rato).
  useEffect(() => {
    void refreshGame(id);
  }, [id, refreshGame]);

  if (!game) {
    return (
      <main className="mx-auto max-w-xl px-4 py-24 text-center">
        <h1 className="text-3xl font-bold">Juego no encontrado</h1>
        <Link to="/" className="mt-4 inline-block text-accent">
          Volver al catálogo
        </Link>
      </main>
    );
  }

  const state = onchain(game);
  const chainStatus =
    game.chain === undefined
      ? "Cargando datos del contrato…"
      : game.chain === "error"
        ? "No se pudo leer el contrato en la red"
        : game.chain === null
          ? isOnchainEnabled()
            ? "Este juego no está registrado en el contrato"
            : "Contrato arcade sin configurar (VITE_ARCADE_CONTRACT_ID)"
          : null;

  const sendTip = async () => {
    if (!wallet) {
      toast.error("Conecta tu wallet primero");
      return;
    }
    if (!state) return;
    setBusy(true);
    try {
      const { hash, balance } = await tipGame(wallet.address, game.id, Number(amount));
      setWallet({ ...wallet, balance });
      toast.success(`Enviaste ${amount} XLM a ${truncateAddress(state.creator, 4, 4)}`, {
        description: `Tx ${hash.slice(0, 12)}…`,
        action: { label: "Ver", onClick: () => window.open(EXPLORER_TX(hash), "_blank") },
      });
      setTipOpen(false);
      void refreshGame(game.id);
    } catch (e) {
      toast.error((e as Error)?.message || "La transacción falló");
    } finally {
      setBusy(false);
    }
  };

  const community = game.community;
  const isCreator = !!community && wallet?.address === community.creator;

  const moderate = async (action: "hide" | "unhide") => {
    if (!wallet || !isAdmin) return;
    setModerating(true);
    try {
      addGame(fromStored(await moderateGame(wallet.address, game.id, action)));
      toast.success(action === "hide" ? "Juego oculto del catálogo" : "Juego visible otra vez");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setModerating(false);
    }
  };

  const resetBoard = async () => {
    if (!wallet || !isAdmin) return;
    if (
      !window.confirm(
        `¿Reiniciar el leaderboard de ${game.title}? El top y los récords empiezan de cero (temporada nueva).`,
      )
    )
      return;
    setModerating(true);
    try {
      const { season, hash } = await resetLeaderboard(wallet.address, game.id);
      await refreshGame(game.id);
      toast.success(`Leaderboard reiniciado: temporada ${season}`, {
        action: { label: "Ver tx", onClick: () => window.open(EXPLORER_TX(hash), "_blank") },
      });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setModerating(false);
    }
  };

  const report = async () => {
    try {
      await reportGame(game.id);
      toast.success("Gracias: el admin revisará el reporte");
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  return (
    <main className="mx-auto max-w-6xl px-4 pb-20 pt-6">
      <Link
        to="/"
        className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" /> Catálogo
      </Link>

      <motion.div
        initial={{ opacity: 0, scale: 0.97 }}
        animate={{ opacity: 1, scale: 1 }}
        className={cn(
          "relative overflow-hidden rounded-2xl border-2 border-foreground bg-primary shadow-hard-lg",
          BOARD_GAMES.has(game.id) ? "aspect-[4/5] sm:aspect-video" : "aspect-video",
        )}
      >
        {game.id === "lumen-runner" ? (
          <LumenRunnerPlayer game={game} />
        ) : game.id === "friendbot-frenzy" ? (
          <FriendbotFrenzyPlayer game={game} />
        ) : game.id === "anchor-wars" ? (
          <AnchorWarsPlayer game={game} />
        ) : game.id === "horizon-chess" ? (
          <HorizonChessPlayer game={game} />
        ) : game.id === "soroban-tactics" ? (
          <SorobanTacticsPlayer game={game} />
        ) : game.buildUrl ? (
          <IframePlayer game={game} />
        ) : (
          <TestPlayer game={game} chainStatus={chainStatus} />
        )}
      </motion.div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-4xl font-semibold">{game.title}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <GlowBadge>Testnet Ready</GlowBadge>
            {community?.hidden && <GlowBadge tone="accent">Oculto por moderación</GlowBadge>}
            {hasReplay(game.id) && <GlowBadge tone="gold">Replay verificado</GlowBadge>}
            {state && <GlowBadge tone="accent">Registrado on-chain</GlowBadge>}
            {state?.verifier && <GlowBadge tone="gold">Anti-trampa</GlowBadge>}
            {game.contractId && <GlowBadge tone="accent">Soroban Powered</GlowBadge>}
            <span className="flex items-center gap-1 text-sm text-muted-foreground">
              <Users className="h-4 w-4" />
              {state ? `${state.plays.toLocaleString("en-US")} partidas` : "—"}
            </span>
            {state && state.tipsXlm > 0 && (
              <span className="flex items-center gap-1 text-sm text-muted-foreground">
                <Coins className="h-4 w-4" />
                {state.tipsXlm.toLocaleString("en-US")} XLM en propinas
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {isCreator && (
            <Button variant="outline" onClick={() => setEditOpen(true)}>
              <Pencil /> Editar
            </Button>
          )}
          {isAdmin && community && (
            <Button
              variant="outline"
              disabled={moderating}
              onClick={() => moderate(community.hidden ? "unhide" : "hide")}
            >
              {moderating ? (
                <Loader2 className="animate-spin" />
              ) : community.hidden ? (
                <Eye />
              ) : (
                <EyeOff />
              )}
              {community.hidden ? "Mostrar" : "Ocultar"} ({community.reports} reportes)
            </Button>
          )}
          {community && !isCreator && !isAdmin && (
            <Button variant="ghost" onClick={report} title="Reportar contenido inapropiado">
              <Flag /> Reportar
            </Button>
          )}
          <Button onClick={() => setTipOpen(true)} variant="stellar" disabled={!state}>
            <Coins /> Tip Developer in Testnet XLM
          </Button>
        </div>
      </div>

      <Tabs defaultValue="leaderboard" className="mt-6">
        <TabsList>
          <TabsTrigger value="about">Descripción</TabsTrigger>
          <TabsTrigger value="controls">Controles</TabsTrigger>
          <TabsTrigger value="dev">Desarrollador</TabsTrigger>
          <TabsTrigger value="leaderboard">On-Chain Leaderboard</TabsTrigger>
        </TabsList>
        <div className="mt-4 rounded-2xl border-2 border-foreground bg-card p-6 shadow-hard">
          <TabsContent value="about">
            <p className="text-muted-foreground">{game.description}</p>
          </TabsContent>
          <TabsContent value="controls">
            {game.controls.length === 0 && (
              <p className="text-muted-foreground">El creador no indicó controles.</p>
            )}
            <ul className="grid gap-2 sm:grid-cols-3">
              {game.controls.map((c) => (
                <li
                  key={c}
                  className="rounded-full border-2 border-foreground bg-background px-4 py-2 font-mono text-sm"
                >
                  {c}
                </li>
              ))}
            </ul>
          </TabsContent>
          <TabsContent value="dev" className="space-y-2">
            {state ? (
              <div className="flex items-center gap-3">
                <div className="grid h-12 w-12 place-items-center rounded-full border-2 border-foreground bg-gold font-display text-xl font-bold text-gold-foreground">
                  G
                </div>
                <div>
                  <div className="font-bold">Creador on-chain</div>
                  <a
                    href={accountUrl(state.creator)}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono text-xs text-muted-foreground break-all underline"
                  >
                    {state.creator}
                  </a>
                </div>
              </div>
            ) : (
              <p className="text-muted-foreground">{chainStatus}</p>
            )}
            {game.contractId && (
              <p className="font-mono text-xs text-foreground break-all">
                Contract: {game.contractId}
              </p>
            )}
          </TabsContent>
          <TabsContent value="leaderboard">
            {state && (
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-xs text-muted-foreground">
                  Temporada {state.season} · top 10 on-chain
                </span>
                {isAdmin && (
                  <Button size="sm" variant="outline" onClick={resetBoard} disabled={moderating}>
                    <RotateCcw /> Reiniciar leaderboard (admin)
                  </Button>
                )}
              </div>
            )}
            {!state ? (
              <p className="text-muted-foreground">{chainStatus}</p>
            ) : state.leaderboard.length === 0 ? (
              <p className="text-muted-foreground">Aún no hay puntajes. ¡Sé el primero!</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-muted-foreground">
                    <tr>
                      <th className="pb-2">Rank</th>
                      <th className="pb-2">Jugador</th>
                      <th className="pb-2 text-right">Puntaje</th>
                      <th className="pb-2 text-right">Ledger</th>
                    </tr>
                  </thead>
                  <tbody>
                    {state.leaderboard.map((e, i) => (
                      <tr
                        key={e.player}
                        className={`border-t border-border ${wallet?.address === e.player ? "bg-primary/10" : ""}`}
                      >
                        <td className="py-2 font-display font-bold">
                          <span
                            className={
                              i === 0
                                ? "rounded-full border-2 border-foreground bg-gold px-2.5 py-0.5 text-gold-foreground"
                                : "px-2.5"
                            }
                          >
                            #{i + 1}
                          </span>
                        </td>
                        <td className="py-2 font-mono">
                          <Link
                            to="/player/$address"
                            params={{ address: e.player }}
                            className="underline decoration-dotted underline-offset-4"
                          >
                            {truncateAddress(e.player, 4, 4)}
                          </Link>
                        </td>
                        <td className="py-2 text-right font-semibold">
                          {e.score.toLocaleString("en-US")}
                        </td>
                        <td className="py-2 text-right">
                          <a
                            href={`${stellarConfig.explorer}/ledger/${e.ledger}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-mono text-xs text-foreground underline decoration-gold decoration-2 underline-offset-4"
                          >
                            #{e.ledger} <ExternalLink className="h-3 w-3" />
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </TabsContent>
        </div>
      </Tabs>

      {community && <EditGameDialog game={game} open={editOpen} onOpenChange={setEditOpen} />}

      <Dialog open={tipOpen} onOpenChange={setTipOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="font-display">Propina para {game.title}</DialogTitle>
            <DialogDescription>
              Envía XLM de Testnet al creador {state ? truncateAddress(state.creator, 4, 4) : ""}{" "}
              vía el contrato del hub.
            </DialogDescription>
          </DialogHeader>
          <div className="flex gap-2">
            {["1", "5", "10", "25"].map((v) => (
              <Button
                key={v}
                variant={amount === v ? "default" : "outline"}
                size="sm"
                onClick={() => setAmount(v)}
              >
                {v}
              </Button>
            ))}
          </div>
          <Input
            type="number"
            min="0"
            step="0.1"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          {wallet && (
            <p className="text-xs text-muted-foreground">
              Balance: {wallet.balance.toFixed(2)} XLM
            </p>
          )}
          <Button onClick={sendTip} disabled={busy} variant="stellar">
            {busy ? <Loader2 className="animate-spin" /> : <Coins />}{" "}
            {wallet ? `Enviar ${amount} XLM` : "Conecta tu wallet primero"}
          </Button>
        </DialogContent>
      </Dialog>
    </main>
  );
}
