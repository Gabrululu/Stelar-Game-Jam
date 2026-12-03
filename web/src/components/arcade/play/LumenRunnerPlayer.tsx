import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Play, RotateCcw, Trophy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatFee, onchain, type Game } from "@/lib/arcade-store";
import {
  GROUND_Y,
  PLAYER_H,
  PLAYER_W,
  PLAYER_X,
  TICKS_PER_SECOND,
  VIEW_H,
  VIEW_W,
  createRun,
  scoreOf,
  step,
  type RunState,
} from "@/games/lumen-runner/sim";
import type { ScoreSession } from "@/services/stellarAdapter";
import { useScoreSubmit } from "./useScoreSubmit";

type Phase = "idle" | "playing" | "over";

const TICK_MS = 1000 / TICKS_PER_SECOND;

/**
 * Lumen Runner jugable. Con wallet y verifier, la partida usa la semilla de la sesión y al
 * final se envía el replay (ticks de salto): el verifier recalcula el puntaje exacto.
 * Sin wallet se puede practicar con una semilla local (no se envía nada).
 */
export function LumenRunnerPlayer({ game }: { game: Game }) {
  const state = onchain(game);
  const { wallet, busy, startSession, submit } = useScoreSubmit(game);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const runRef = useRef<RunState | null>(null);
  const jumpsRef = useRef<number[]>([]);
  const pendingJump = useRef(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [session, setSession] = useState<ScoreSession | null>(null);
  const [result, setResult] = useState<{ score: number; ticks: number } | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [hud, setHud] = useState(0);

  const maxTicks = (session?.rule.maxSeconds ?? 1800) * TICKS_PER_SECOND;

  const begin = async (competitive: boolean) => {
    let s: ScoreSession | null = null;
    if (competitive) {
      s = await startSession();
      if (!s) return;
    }
    setSession(s);
    const seed = s ? s.seed : crypto.getRandomValues(new Uint32Array(1))[0]! | 0;
    runRef.current = createRun(seed);
    jumpsRef.current = [];
    pendingJump.current = false;
    setResult(null);
    setSubmitted(false);
    setPhase("playing");
    canvasRef.current?.focus();
  };

  const press = useCallback(() => {
    pendingJump.current = true;
  }, []);

  // Teclado
  useEffect(() => {
    if (phase !== "playing") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Space" || e.code === "ArrowUp" || e.code === "KeyW") {
        e.preventDefault();
        press();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, press]);

  // Bucle de juego: ticks fijos a 60/s (igual que el verifier), dibujo en cada frame.
  useEffect(() => {
    if (phase !== "playing") return;
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    const frame = (now: number) => {
      const run = runRef.current!;
      acc += Math.min(250, now - last); // pestaña en segundo plano: no "saltar" el tiempo
      last = now;
      while (acc >= TICK_MS && run.alive && run.tick < maxTicks) {
        acc -= TICK_MS;
        // Solo se registran saltos con efecto (en el suelo), igual que la simulación.
        const jump = pendingJump.current && run.y === 0 && run.vy === 0;
        pendingJump.current = false;
        if (jump) jumpsRef.current.push(run.tick + 1);
        step(run, jump);
      }
      draw(ctx, run);
      setHud(scoreOf(run));
      if (!run.alive || run.tick >= maxTicks) {
        setResult({ score: scoreOf(run), ticks: run.tick });
        setPhase("over");
        return;
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [phase, maxTicks]);

  // Primer cuadro al montar
  useEffect(() => {
    const ctx = canvasRef.current?.getContext("2d");
    if (ctx) draw(ctx, createRun(7));
  }, []);

  const send = async () => {
    if (!result || !session) return;
    const ok = await submit(result.score, session.token, {
      jumps: jumpsRef.current,
      ticks: result.ticks,
    });
    if (ok) setSubmitted(true);
  };

  const competitive = Boolean(wallet && state?.verifier);

  return (
    <div className="relative flex h-full w-full flex-col items-center justify-center bg-[#141414]">
      <canvas
        ref={canvasRef}
        width={VIEW_W}
        height={VIEW_H}
        tabIndex={0}
        onPointerDown={(e) => {
          e.preventDefault();
          if (phase === "playing") press();
        }}
        aria-label="Lumen Runner: pulsa Espacio, flecha arriba o toca para saltar"
        className="w-full max-w-full touch-none outline-none"
        style={{ imageRendering: "pixelated" }}
      />
      {phase === "playing" && (
        <div className="pointer-events-none absolute left-4 top-3 font-mono text-sm text-[#f2d61a]">
          {hud.toLocaleString("en-US")} pts {session ? "· partida verificada" : "· práctica"}
        </div>
      )}
      {phase !== "playing" && (
        <div className="absolute inset-0 grid place-items-center bg-black/55 p-4 text-center">
          <div className="flex max-w-md flex-col items-center gap-3">
            <h2 className="font-display text-4xl font-semibold text-[#f7f3e8]">
              {phase === "over" ? "¡Fin de la carrera!" : game.title}
            </h2>
            {phase === "over" && result ? (
              <p className="font-mono text-lg text-[#f2d61a]">
                {result.score.toLocaleString("en-US")} pts ·{" "}
                {(result.ticks / TICKS_PER_SECOND).toFixed(1)} s
              </p>
            ) : (
              <p className="font-mono text-sm text-[#f7f3e8]/80">
                Espacio / ↑ / toque para saltar. Recoge lumens, esquiva las cajas.
                {state ? ` · ${formatFee(state.feeXlm)} por partida` : ""}
              </p>
            )}
            {phase === "over" && session && !submitted && (
              <Button onClick={send} disabled={busy} size="lg" variant="stellar">
                {busy ? <Loader2 className="animate-spin" /> : <Trophy />} Enviar puntaje on-chain
              </Button>
            )}
            {phase === "over" && session && submitted && (
              <p className="text-sm text-[#f7f3e8]">Puntaje registrado. ¡Mira el leaderboard!</p>
            )}
            <div className="flex flex-wrap justify-center gap-2">
              <Button
                onClick={() => begin(competitive)}
                disabled={busy || (!!wallet && !state)}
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
            </div>
            {!wallet && (
              <p className="text-xs text-[#f7f3e8]/70">
                Conecta tu wallet para competir en el leaderboard on-chain.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ----- Dibujo ---------------------------------------------------------------------

const GOLD = "#f2d61a";
const INK = "#141414";

function draw(ctx: CanvasRenderingContext2D, s: RunState) {
  // Cielo
  const sky = ctx.createLinearGradient(0, 0, 0, VIEW_H);
  sky.addColorStop(0, "#1d1b2e");
  sky.addColorStop(1, "#3b3320");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);

  // Luna
  ctx.fillStyle = "#f6e27a";
  ctx.beginPath();
  ctx.arc(680, 60, 26, 0, Math.PI * 2);
  ctx.fill();

  // Ciudad en paralaje (dos capas, deterministas por posición)
  skyline(ctx, s.distance * 0.2, 150, "#2a2638", 70);
  skyline(ctx, s.distance * 0.5, 190, "#1f1c17", 110);

  // Suelo / tejados
  ctx.fillStyle = "#26231b";
  ctx.fillRect(0, GROUND_Y, VIEW_W, VIEW_H - GROUND_Y);
  ctx.fillStyle = GOLD;
  ctx.fillRect(0, GROUND_Y, VIEW_W, 3);
  ctx.fillStyle = "#3a3526";
  const off = s.distance % 40;
  for (let x = -off; x < VIEW_W; x += 40) ctx.fillRect(x, GROUND_Y + 14, 22, 3);

  // Lumens
  for (const c of s.pickups) {
    if (c.taken) continue;
    const x = c.x - s.distance;
    const y = GROUND_Y - c.y;
    ctx.fillStyle = GOLD;
    ctx.beginPath();
    ctx.arc(x, y, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = INK;
    ctx.beginPath();
    ctx.moveTo(x, y - 7);
    ctx.lineTo(x + 2, y - 2);
    ctx.lineTo(x + 7, y);
    ctx.lineTo(x + 2, y + 2);
    ctx.lineTo(x, y + 7);
    ctx.lineTo(x - 2, y + 2);
    ctx.lineTo(x - 7, y);
    ctx.lineTo(x - 2, y - 2);
    ctx.closePath();
    ctx.fill();
  }

  // Obstáculos (cajas de transacciones fallidas)
  for (const o of s.obstacles) {
    const x = o.x - s.distance;
    const y = GROUND_Y - o.h;
    ctx.fillStyle = "#0e0e0e";
    ctx.fillRect(x, y, o.w, o.h);
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 1, y + 1, o.w - 2, o.h - 2);
    ctx.beginPath();
    ctx.moveTo(x + 4, y + 4);
    ctx.lineTo(x + o.w - 4, y + o.h - 4);
    ctx.moveTo(x + o.w - 4, y + 4);
    ctx.lineTo(x + 4, y + o.h - 4);
    ctx.stroke();
  }

  // Corredora
  const px = PLAYER_X;
  const py = GROUND_Y - s.y - PLAYER_H;
  const stride = s.y === 0 ? Math.floor(s.tick / 6) % 2 : 2;
  ctx.fillStyle = GOLD;
  ctx.fillRect(px + 8, py, 18, 16); // cabeza
  ctx.fillStyle = INK;
  ctx.fillRect(px + 18, py + 5, 6, 3); // visor
  ctx.fillStyle = GOLD;
  ctx.fillRect(px + 6, py + 16, 22, 16); // torso
  ctx.fillRect(px + (stride === 0 ? 2 : 6), py + 32, 8, 14); // piernas
  ctx.fillRect(px + (stride === 1 ? 24 : 20), py + 32, 8, 14);
  ctx.fillStyle = "#f6e27a";
  ctx.fillRect(px - 6, py + 4, 10, 4); // estela
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2;
  ctx.strokeRect(px + 6, py, PLAYER_W - 12, PLAYER_H - 14);

  if (!s.alive) {
    ctx.fillStyle = "rgba(0,0,0,0.25)";
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  }
}

function skyline(
  ctx: CanvasRenderingContext2D,
  offset: number,
  baseY: number,
  color: string,
  maxH: number,
) {
  ctx.fillStyle = color;
  const w = 60;
  const start = Math.floor(offset / w);
  for (let i = start; i < start + VIEW_W / w + 2; i++) {
    const h = 30 + (((i * 2654435761) >>> 0) % maxH);
    const x = i * w - offset;
    ctx.fillRect(x, baseY + 60 - h, w - 6, h + GROUND_Y);
  }
}
