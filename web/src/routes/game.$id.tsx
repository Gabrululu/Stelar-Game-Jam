import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { ArrowLeft, Coins, ExternalLink, Gamepad2, Loader2, Trophy, Users } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import { formatFee, onchain, useArcade } from "@/lib/arcade-store";
import { GlowBadge } from "@/components/arcade/GameCard";
import {
  EXPLORER_TX,
  getBalance,
  startVerifiedPlay,
  submitScore,
  tipGame,
  truncateAddress,
  type ScoreSession,
} from "@/services/stellarAdapter";
import { accountUrl, isOnchainEnabled, stellarConfig } from "@/lib/stellar";
import { maxAllowedScore, ruleFor } from "@/lib/score-rules";

export const Route = createFileRoute("/game/$id")({
  head: () => ({
    meta: [
      { title: "Game Player — Stellar Arcade Hub" },
      {
        name: "description",
        content: "Juega, compite en el leaderboard on-chain y da propinas en XLM de Testnet.",
      },
      { property: "og:title", content: "Game Player — Stellar Arcade Hub" },
      { property: "og:description", content: "Leaderboards verificables en Stellar Testnet." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: GamePage,
});

function GamePage() {
  const { id } = Route.useParams();
  const { games, wallet, setWallet, refreshGame } = useArcade();
  const game = games.find((g) => g.id === id);
  const [tipOpen, setTipOpen] = useState(false);
  const [amount, setAmount] = useState("5");
  const [busy, setBusy] = useState(false);
  const [scoring, setScoring] = useState(false);
  /** Partida vigilada por el verifier en curso (juegos con verifier on-chain). */
  const [session, setSession] = useState<ScoreSession | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!session) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [session]);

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

  const refreshBalance = async () => {
    if (!wallet) return;
    const { balance, funded } = await getBalance(wallet.address);
    setWallet({ ...wallet, balance, funded });
  };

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

  const verified = Boolean(state?.verifier);
  const elapsed = session ? Math.max(0, (now - session.startedAt) / 1000) : 0;
  const maxNow = session ? maxAllowedScore(session.rule, elapsed) : 0;

  const startVerified = async () => {
    if (!wallet) {
      toast.error("Conecta tu wallet para jugar");
      return;
    }
    setScoring(true);
    try {
      const s = await startVerifiedPlay(game.id, wallet.address);
      setNow(Date.now());
      setSession(s);
    } catch (e) {
      toast.error((e as Error)?.message || "No se pudo abrir la partida");
    } finally {
      setScoring(false);
    }
  };

  /**
   * Partida de prueba: ningún juego tiene build todavía, así que el puntaje se genera aquí.
   * Todo lo demás es real: sesión del verifier, co-firma, firma de la wallet y contrato.
   */
  const playTest = async () => {
    if (!wallet) {
      toast.error("Conecta tu wallet para registrar tu puntaje");
      return;
    }
    if (!state) return;
    if (verified && !session) return startVerified();
    setScoring(true);
    const score = session
      ? Math.floor(maxNow * (0.4 + Math.random() * 0.55))
      : Math.floor(ruleFor(game.id).maxScore * (0.05 + Math.random() * 0.25));
    try {
      const res = await submitScore(game.id, wallet.address, score, session?.token);
      setSession(null);
      await Promise.all([refreshGame(game.id), refreshBalance()]);
      toast.success(`Puntaje ${score.toLocaleString("en-US")} registrado on-chain`, {
        description: res.rank
          ? `Puesto #${res.rank} del top`
          : "No entró al top 10 (o no superó tu récord)",
        action: { label: "Ver tx", onClick: () => window.open(EXPLORER_TX(res.hash), "_blank") },
      });
    } catch (e) {
      toast.error((e as Error)?.message || "No se pudo registrar el puntaje");
    } finally {
      setScoring(false);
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
        className="relative aspect-video overflow-hidden rounded-2xl border-2 border-foreground bg-primary shadow-hard-lg"
      >
        {game.buildUrl ? (
          <iframe
            src={game.buildUrl}
            title={game.title}
            sandbox="allow-scripts allow-same-origin allow-pointer-lock"
            className="h-full w-full"
          />
        ) : (
          <div className="relative grid h-full place-items-center dot-bg">
            <img
              src={game.cover}
              alt=""
              className="absolute inset-0 h-full w-full object-cover opacity-30 blur-sm"
            />
            <div className="relative flex flex-col items-center gap-4 text-center">
              <motion.div
                animate={{ rotate: [0, 8, -8, 0] }}
                transition={{ repeat: Infinity, duration: 3 }}
              >
                <Gamepad2 className="h-16 w-16 text-gold" />
              </motion.div>
              <h2 className="text-4xl font-semibold text-primary-foreground">{game.title}</h2>
              <p className="font-mono text-sm text-primary-foreground/70">
                {state
                  ? `Partida de prueba (puntaje generado hasta que el juego tenga build) · ${formatFee(state.feeXlm)} por partida`
                  : chainStatus}
              </p>
              {session ? (
                <>
                  <p className="font-mono text-sm text-primary-foreground">
                    Partida verificada en curso · {Math.floor(elapsed)} s · máx{" "}
                    {maxNow.toLocaleString("en-US")} pts
                  </p>
                  <div className="flex gap-2">
                    <Button
                      onClick={playTest}
                      disabled={scoring || elapsed < session.rule.minSeconds}
                      size="lg"
                      variant="stellar"
                    >
                      {scoring ? <Loader2 className="animate-spin" /> : <Trophy />}{" "}
                      {elapsed < session.rule.minSeconds
                        ? `Juega al menos ${session.rule.minSeconds} s`
                        : "Terminar y enviar puntaje"}
                    </Button>
                    <Button
                      size="lg"
                      variant="outline"
                      onClick={() => setSession(null)}
                      disabled={scoring}
                    >
                      Cancelar
                    </Button>
                  </div>
                </>
              ) : (
                <Button onClick={playTest} disabled={scoring || !state} size="lg" variant="stellar">
                  {scoring ? <Loader2 className="animate-spin" /> : <Trophy />}{" "}
                  {verified ? "Empezar partida verificada" : "Jugar partida de prueba"}
                </Button>
              )}
            </div>
          </div>
        )}
      </motion.div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-4xl font-semibold">{game.title}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <GlowBadge>Testnet Ready</GlowBadge>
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
        <Button onClick={() => setTipOpen(true)} variant="stellar" disabled={!state}>
          <Coins /> Tip Developer in Testnet XLM
        </Button>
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
                        <td className="py-2 font-mono">{truncateAddress(e.player, 4, 4)}</td>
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
