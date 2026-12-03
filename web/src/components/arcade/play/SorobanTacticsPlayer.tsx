import { useCallback, useEffect, useRef, useState } from "react";
import {
  Bug,
  Eye,
  Flag,
  Loader2,
  Mountain,
  Play,
  Radio,
  RotateCcw,
  Shield,
  Skull,
  SkipForward,
  Trophy,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { formatFee, onchain, type Game } from "@/lib/arcade-store";
import {
  H,
  MAX_TURNS,
  NAMES,
  STATS,
  W,
  WAVES,
  alive,
  applyAction,
  canAttack,
  canMove,
  createGame,
  isRock,
  reachable,
  scoreOf,
  targets,
  unitAt,
  type Action,
  type Kind,
  type TacticsState,
} from "@/games/soroban-tactics/sim";
import type { ScoreSession } from "@/services/stellarAdapter";
import { cn } from "@/lib/utils";
import { useScoreSubmit } from "./useScoreSubmit";

type Phase = "idle" | "playing" | "over";

const ICONS: Record<Kind, LucideIcon> = {
  validator: Shield,
  oracle: Eye,
  scout: Zap,
  glitch: Bug,
  spammer: Radio,
  brute: Skull,
};

/**
 * Soroban Tactics jugable. Con wallet y verifier, la partida usa la semilla de la sesión y al
 * final se envían las acciones: el verifier las reproduce y recalcula el puntaje.
 */
export function SorobanTacticsPlayer({ game }: { game: Game }) {
  const chain = onchain(game);
  const { wallet, busy, startSession, submit } = useScoreSubmit(game);
  const gameRef = useRef<TacticsState>(createGame(11));
  const actionsRef = useRef<Action[]>([]);
  const [, setVersion] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [session, setSession] = useState<ScoreSession | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const s = gameRef.current;

  const begin = async (competitive: boolean) => {
    let ses: ScoreSession | null = null;
    if (competitive) {
      ses = await startSession();
      if (!ses) return;
    }
    setSession(ses);
    const seed = ses ? ses.seed : crypto.getRandomValues(new Uint32Array(1))[0]! | 0;
    gameRef.current = createGame(seed);
    actionsRef.current = [];
    setSelected(gameRef.current.units.find((u) => u.side === "p")!.id);
    setSubmitted(false);
    setPhase("playing");
  };

  const act = useCallback((a: Action) => {
    const g = gameRef.current;
    try {
      applyAction(g, a);
    } catch (e) {
      toast.error((e as Error).message.replace("Replay inválido: ", ""));
      return;
    }
    actionsRef.current.push(a);
    if (a[0] === "e") {
      // Nuevo turno: selecciona la primera unidad viva.
      setSelected(g.units.find((u) => u.side === "p" && alive(u))?.id ?? null);
    }
    setVersion((v) => v + 1);
    if (g.over) setPhase("over");
  }, []);

  // E: terminar turno
  useEffect(() => {
    if (phase !== "playing") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "KeyE" && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        act(["e"]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, act]);

  const sel = selected != null ? s.units.find((u) => u.id === selected && alive(u)) : undefined;
  const moves = phase === "playing" && sel && canMove(sel) ? reachable(s, sel) : [];
  const hits = phase === "playing" && sel && canAttack(sel) ? targets(s, sel) : [];

  const onCell = (x: number, y: number) => {
    if (phase !== "playing") return;
    const u = unitAt(s, x, y);
    if (u?.side === "p") {
      setSelected(u.id);
      return;
    }
    if (!sel) return;
    if (u && hits.some((t) => t.id === u.id)) act(["a", sel.id, u.id]);
    else if (moves.some((c) => c.x === x && c.y === y)) act(["m", sel.id, x, y]);
  };

  const send = async () => {
    if (!session) return;
    const ok = await submit(scoreOf(s), session.token, { actions: actionsRef.current });
    if (ok) setSubmitted(true);
  };

  const competitive = Boolean(wallet && chain?.verifier);
  const players = s.units.filter((u) => u.side === "p");

  return (
    <div className="relative flex h-full w-full flex-col gap-2 bg-[#141414] p-2 text-[#f7f3e8] sm:flex-row sm:gap-3 sm:p-3">
      {/* Tablero */}
      <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center">
        <div
          className="grid aspect-[4/3] max-h-full w-full max-w-full gap-[2px] sm:h-full sm:w-auto sm:gap-[3px]"
          style={{
            gridTemplateColumns: `repeat(${W}, 1fr)`,
            gridTemplateRows: `repeat(${H}, 1fr)`,
          }}
          role="grid"
          aria-label="Tablero de Soroban Tactics"
        >
          {Array.from({ length: W * H }, (_, i) => {
            const x = i % W;
            const y = Math.floor(i / W);
            const u = unitAt(s, x, y);
            const rock = isRock(s, x, y);
            const canGo = moves.some((c) => c.x === x && c.y === y);
            const canHit = !!u && hits.some((t) => t.id === u.id);
            const Icon = u ? ICONS[u.kind] : rock ? Mountain : null;
            const label = u
              ? `${NAMES[u.kind]} ${u.side === "p" ? "aliado" : "enemigo"}, ${u.hp}/${u.maxHp} de vida`
              : rock
                ? "Roca"
                : canGo
                  ? "Mover aquí"
                  : `Celda ${x + 1},${y + 1}`;
            return (
              <button
                key={i}
                type="button"
                role="gridcell"
                aria-label={label}
                onClick={() => onCell(x, y)}
                className={cn(
                  "relative grid place-items-center rounded-[4px] border transition-colors",
                  rock
                    ? "border-[#3a3526] bg-[#26231b]"
                    : (x + y) % 2
                      ? "border-[#2a2638] bg-[#1d1b2e]"
                      : "border-[#2a2638] bg-[#211f33]",
                  canGo && "border-[#f2d61a]/60 bg-[#f2d61a]/15 hover:bg-[#f2d61a]/30",
                  canHit && "border-[#e5484d] bg-[#e5484d]/25 hover:bg-[#e5484d]/40",
                  u?.id === sel?.id && "ring-2 ring-[#f2d61a]",
                  u?.side === "p" && (u.acted || (u.moved && hits.length === 0)) && "opacity-60",
                )}
              >
                {Icon && (
                  <Icon
                    className={cn(
                      "h-1/2 w-1/2",
                      rock
                        ? "text-[#5b5340]"
                        : u?.side === "p"
                          ? "text-[#f2d61a]"
                          : "text-[#e5484d]",
                    )}
                  />
                )}
                {u && (
                  <span className="absolute inset-x-1 bottom-1 h-1 overflow-hidden rounded bg-black/60">
                    <span
                      className={cn(
                        "block h-full",
                        u.side === "p" ? "bg-[#f2d61a]" : "bg-[#e5484d]",
                      )}
                      style={{ width: `${(u.hp / u.maxHp) * 100}%` }}
                    />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Panel */}
      <div className="flex w-full shrink-0 flex-col gap-1.5 overflow-hidden font-mono text-xs sm:w-52 sm:gap-2">
        <div className="text-sm font-bold text-[#f2d61a]">
          {scoreOf(s).toLocaleString("en-US")} pts
        </div>
        <div>
          Oleada {Math.min(s.wave, WAVES)}/{WAVES} · Turno {Math.min(s.turn, MAX_TURNS)}/{MAX_TURNS}
        </div>
        <ul className="grid grid-cols-3 gap-1 sm:grid-cols-1">
          {players.map((u) => {
            const Icon = ICONS[u.kind];
            const st = STATS[u.kind];
            return (
              <li key={u.id}>
                <button
                  type="button"
                  disabled={!alive(u) || phase !== "playing"}
                  onClick={() => setSelected(u.id)}
                  className={cn(
                    "flex w-full items-center gap-2 rounded border px-2 py-1 text-left",
                    u.id === sel?.id ? "border-[#f2d61a]" : "border-white/10",
                    !alive(u) && "line-through opacity-40",
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0 text-[#f2d61a]" />
                  <span className="flex-1 truncate">
                    <span className="hidden sm:inline">{NAMES[u.kind]} </span>
                    {u.hp}/{u.maxHp}
                  </span>
                  <span
                    className="hidden text-[10px] opacity-70 sm:inline"
                    title="ataque / movimiento / alcance"
                  >
                    {st.atk}/{st.move}/{st.range}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {phase === "playing" && (
          <div className="flex gap-1 sm:flex-col">
            <Button size="sm" variant="stellar" className="flex-1" onClick={() => act(["e"])}>
              <SkipForward /> Terminar turno (E)
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="flex-1 border-white/20 bg-transparent text-[#f7f3e8]"
              onClick={() => setPhase("over")}
            >
              <Flag /> Rendirse
            </Button>
          </div>
        )}
        <ol className="mt-auto space-y-0.5 text-[10px] leading-tight opacity-80" aria-live="polite">
          {s.log.map((l, i) => (
            <li
              key={`${s.actions}-${i}`}
              className={cn(i < s.log.length - 2 && "hidden sm:list-item")}
            >
              {l}
            </li>
          ))}
        </ol>
      </div>

      {phase !== "playing" && (
        <div className="absolute inset-0 grid place-items-center bg-black/60 p-4 text-center">
          <div className="flex max-w-md flex-col items-center gap-3">
            <h2 className="font-display text-4xl font-semibold">
              {phase === "over" ? (s.won ? "¡Red asegurada!" : "Fin de la partida") : game.title}
            </h2>
            {phase === "over" ? (
              <p className="font-mono text-lg text-[#f2d61a]">
                {scoreOf(s).toLocaleString("en-US")} pts · {s.kills} bugs · oleada{" "}
                {Math.min(s.wave, WAVES)}/{WAVES}
              </p>
            ) : (
              <p className="font-mono text-sm opacity-80">
                Sobrevive {WAVES} oleadas de bugs en {MAX_TURNS} turnos. Elige una unidad, muévela
                (celdas doradas) y ataca (rojas). E termina el turno.
                {chain ? ` · ${formatFee(chain.feeXlm)} por partida` : ""}
              </p>
            )}
            {phase === "over" && session && !submitted && (
              <Button onClick={send} disabled={busy} size="lg" variant="stellar">
                {busy ? <Loader2 className="animate-spin" /> : <Trophy />} Enviar puntaje on-chain
              </Button>
            )}
            {phase === "over" && session && submitted && (
              <p className="text-sm">Puntaje registrado. ¡Mira el leaderboard!</p>
            )}
            <Button
              onClick={() => begin(competitive)}
              disabled={busy || (!!wallet && !chain)}
              size="lg"
              variant={phase === "over" && session && !submitted ? "outline" : "stellar"}
            >
              {busy ? (
                <Loader2 className="animate-spin" />
              ) : phase === "over" ? (
                <RotateCcw />
              ) : (
                <Play />
              )}
              {competitive ? "Jugar partida verificada" : "Jugar (práctica)"}
            </Button>
            {!wallet && (
              <p className="text-xs opacity-70">
                Conecta tu wallet para competir en el leaderboard on-chain.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
