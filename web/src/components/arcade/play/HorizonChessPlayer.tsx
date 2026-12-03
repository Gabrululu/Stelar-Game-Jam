import { useCallback, useEffect, useRef, useState } from "react";
import { Flag, Handshake, Loader2, Play, RotateCcw, Trophy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { formatFee, onchain, type Game } from "@/lib/arcade-store";
import {
  B,
  K,
  MAX_PLAYER_MOVES,
  N,
  P,
  PROMO_LETTER,
  Q,
  R,
  createGame,
  inCheck,
  legalMoves,
  play,
  scoreOf,
  squareName,
  type Action,
  type ChessState,
  type Move,
} from "@/games/horizon-chess/sim";
import type { ScoreSession } from "@/services/stellarAdapter";
import { cn } from "@/lib/utils";
import { useScoreSubmit } from "./useScoreSubmit";

type Phase = "idle" | "playing" | "over";

// Glifos rellenos para ambos bandos (el color lo da el CSS).
const GLYPH: Record<number, string> = {
  [P]: "♟",
  [N]: "♞",
  [B]: "♝",
  [R]: "♜",
  [Q]: "♛",
  [K]: "♚",
};
const NAME: Record<number, string> = {
  [P]: "peón",
  [N]: "caballo",
  [B]: "alfil",
  [R]: "torre",
  [Q]: "dama",
  [K]: "rey",
};

/**
 * Horizon Chess jugable: blancas contra la IA del hub. Con wallet y verifier, la partida usa la
 * semilla de la sesión y al final se envían las jugadas: el verifier las reproduce.
 */
export function HorizonChessPlayer({ game }: { game: Game }) {
  const chain = onchain(game);
  const { wallet, busy, startSession, submit } = useScoreSubmit(game);
  const [state, setState] = useState<ChessState>(() => createGame(1));
  const actionsRef = useRef<Action[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [promo, setPromo] = useState<Move[] | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [session, setSession] = useState<ScoreSession | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [log, setLog] = useState<string[]>([]);

  const begin = async (competitive: boolean) => {
    let ses: ScoreSession | null = null;
    if (competitive) {
      ses = await startSession();
      if (!ses) return;
    }
    setSession(ses);
    const seed = ses ? ses.seed : crypto.getRandomValues(new Uint32Array(1))[0]! | 0;
    setState(createGame(seed));
    actionsRef.current = [];
    setSelected(null);
    setPromo(null);
    setLog([]);
    setSubmitted(false);
    setPhase("playing");
  };

  const act = useCallback(
    (a: Action) => {
      let next: ChessState;
      try {
        next = play(state, a);
      } catch (e) {
        toast.error((e as Error).message.replace("Replay inválido: ", ""));
        return;
      }
      actionsRef.current.push(a);
      setSelected(null);
      setPromo(null);
      if (a === "draw") {
        if (next.result) toast.success("La IA acepta tablas");
        else toast.info("La IA rechaza las tablas");
      } else {
        const ai = next.turn === 1 && next.last;
        setLog((l) =>
          [
            ...l,
            `${next.playerMoves}. ${a}${ai ? ` · IA ${squareName(next.last!.from)}${squareName(next.last!.to)}` : ""}`,
          ].slice(-6),
        );
      }
      setState(next);
      if (next.result) setPhase("over");
    },
    [state],
  );

  // R rendirse · D ofrecer tablas
  useEffect(() => {
    if (phase !== "playing") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.code === "KeyR") setPhase("over");
      else if (e.code === "KeyD") act("draw");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, act]);

  const moves = phase === "playing" && state.turn === 1 ? legalMoves(state) : [];
  const targets = selected != null ? moves.filter((m) => m.from === selected) : [];
  const check = inCheck(state.board, state.turn);

  const onSquare = (sq: number) => {
    if (phase !== "playing") return;
    const p = state.board[sq]!;
    if (p > 0) {
      setSelected(sq === selected ? null : sq);
      setPromo(null);
      return;
    }
    const options = targets.filter((m) => m.to === sq);
    if (options.length === 0) return;
    if (options.length > 1)
      setPromo(options); // coronación: elegir pieza
    else act(squareName(options[0]!.from) + squareName(options[0]!.to));
  };

  const send = async () => {
    if (!session) return;
    const ok = await submit(scoreOf(state), session.token, { actions: actionsRef.current });
    if (ok) setSubmitted(true);
  };

  const competitive = Boolean(wallet && chain?.verifier);
  const status = state.result
    ? `${state.result === "win" ? "Ganaste" : state.result === "loss" ? "Perdiste" : "Tablas"} · ${state.reason}`
    : check
      ? "¡Jaque!"
      : "Tu turno (blancas)";

  return (
    <div className="relative flex h-full w-full flex-col gap-2 bg-[#141414] p-2 text-[#f7f3e8] sm:flex-row sm:gap-3 sm:p-3">
      <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center">
        <div
          className="grid aspect-square max-h-full w-full max-w-full grid-cols-8 grid-rows-8 overflow-hidden rounded-md border-2 border-[#f2d61a]/40 sm:h-full sm:w-auto"
          role="grid"
          aria-label="Tablero de ajedrez"
        >
          {Array.from({ length: 64 }, (_, i) => {
            // Fila 8 arriba (blancas abajo).
            const sq = (7 - Math.floor(i / 8)) * 8 + (i % 8);
            const p = state.board[sq]!;
            const kind = Math.abs(p);
            const dark = ((sq >> 3) + (sq & 7)) % 2 === 0;
            const target = targets.some((m) => m.to === sq);
            const last = state.last && (state.last.from === sq || state.last.to === sq);
            const checked = check && p === K * state.turn;
            return (
              <button
                key={sq}
                type="button"
                role="gridcell"
                onClick={() => onSquare(sq)}
                aria-label={`${squareName(sq)}${p ? `, ${NAME[kind]} ${p > 0 ? "blanco" : "negro"}` : ""}${target ? ", destino posible" : ""}`}
                className={cn(
                  "relative grid place-items-center leading-none",
                  dark ? "bg-[#2a2638]" : "bg-[#3d3852]",
                  last && "bg-[#f2d61a]/25",
                  sq === selected && "bg-[#f2d61a]/45",
                  checked && "bg-[#e5484d]/60",
                )}
              >
                {p !== 0 && (
                  <span
                    className={cn(
                      "select-none text-[min(7vw,2.4rem)] sm:text-[min(4.2vw,2.4rem)]",
                      p > 0
                        ? "text-[#f2d61a] [text-shadow:0_1px_0_#141414,0_0_2px_#141414]"
                        : "text-[#141414] [text-shadow:0_0_2px_#e5484d]",
                    )}
                  >
                    {GLYPH[kind]}
                  </span>
                )}
                {target && (
                  <span
                    className={cn(
                      "pointer-events-none absolute rounded-full",
                      p ? "inset-1 border-2 border-[#f2d61a]" : "h-1/4 w-1/4 bg-[#f2d61a]/70",
                    )}
                  />
                )}
                {i % 8 === 0 && (
                  <span className="absolute left-0.5 top-0.5 text-[9px] opacity-50">
                    {(sq >> 3) + 1}
                  </span>
                )}
                {i >= 56 && (
                  <span className="absolute bottom-0 right-0.5 text-[9px] opacity-50">
                    {"abcdefgh"[sq & 7]}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex w-full shrink-0 flex-col gap-1.5 font-mono text-xs sm:w-52 sm:gap-2">
        <div className="flex items-baseline justify-between gap-2 sm:block">
          <div className="text-sm font-bold text-[#f2d61a]">
            {scoreOf(state).toLocaleString("en-US")} pts
          </div>
          <div>
            Jugada {state.playerMoves}/{MAX_PLAYER_MOVES}
          </div>
        </div>
        <div className={cn(check && !state.result && "text-[#e5484d]")}>{status}</div>
        <div className="opacity-80">Material capturado: {state.captured}</div>
        {promo && (
          <div className="flex gap-1" role="group" aria-label="Elige la pieza de coronación">
            {promo.map((m) => (
              <Button
                key={m.promo}
                size="sm"
                variant="stellar"
                className="flex-1 px-0 text-lg"
                aria-label={`Coronar ${NAME[m.promo]}`}
                onClick={() => act(squareName(m.from) + squareName(m.to) + PROMO_LETTER[m.promo])}
              >
                {GLYPH[m.promo]}
              </Button>
            ))}
          </div>
        )}
        {phase === "playing" && (
          <div className="flex gap-1 sm:flex-col">
            <Button
              size="sm"
              variant="outline"
              className="flex-1 border-white/20 bg-transparent text-[#f7f3e8]"
              onClick={() => act("draw")}
              disabled={state.drawOffers >= 3}
            >
              <Handshake /> Ofrecer tablas (D)
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="flex-1 border-white/20 bg-transparent text-[#f7f3e8]"
              onClick={() => setPhase("over")}
            >
              <Flag /> Rendirse (R)
            </Button>
          </div>
        )}
        <ol className="mt-auto space-y-0.5 text-[10px] leading-tight opacity-80" aria-live="polite">
          {log.map((l, i) => (
            <li key={`${l}-${i}`} className={cn(i < log.length - 2 && "hidden sm:list-item")}>
              {l}
            </li>
          ))}
        </ol>
      </div>

      {phase !== "playing" && (
        <div className="absolute inset-0 grid place-items-center bg-black/60 p-4 text-center">
          <div className="flex max-w-md flex-col items-center gap-3">
            <h2 className="font-display text-4xl font-semibold">
              {phase === "over"
                ? state.result === "win"
                  ? "¡Jaque mate!"
                  : state.result === "draw"
                    ? "Tablas"
                    : "Partida terminada"
                : game.title}
            </h2>
            {phase === "over" ? (
              <p className="font-mono text-lg text-[#f2d61a]">
                {scoreOf(state).toLocaleString("en-US")} pts · {state.playerMoves} jugadas
                {state.reason ? ` · ${state.reason}` : " · Rendición"}
              </p>
            ) : (
              <p className="font-mono text-sm opacity-80">
                Juegas con blancas contra la IA del hub. Victoria: 1000 pts + bono por ganar en
                menos de 60 jugadas. Tablas: 300. Siempre suma 10 por peón de material capturado.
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
