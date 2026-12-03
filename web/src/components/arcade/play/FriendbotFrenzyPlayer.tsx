import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Play, RotateCcw, Trophy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatFee, onchain, type Game } from "@/lib/arcade-store";
import {
  BASKET_Y,
  ITEM_R,
  LIVES,
  ROUND_TICKS,
  TICKS_PER_SECOND,
  VIEW_H,
  VIEW_W,
  basketWidth,
  boosted,
  canBoost,
  createRun,
  scoreOf,
  step,
  type FrenzyState,
  type Item,
} from "@/games/friendbot-frenzy/sim";
import type { ScoreSession } from "@/services/stellarAdapter";
import { useScoreSubmit } from "./useScoreSubmit";

type Phase = "idle" | "playing" | "over";

const TICK_MS = 1000 / TICKS_PER_SECOND;
const KEY_STEP = 12; // px por tick con el teclado

/**
 * Friendbot Frenzy jugable. Con wallet y verifier, la partida usa la semilla de la sesión y al
 * final se envía el replay (movimientos de la cesta y power-ups): el verifier recalcula el
 * puntaje. Sin wallet se practica con una semilla local.
 */
export function FriendbotFrenzyPlayer({ game }: { game: Game }) {
  const state = onchain(game);
  const { wallet, busy, startSession, submit } = useScoreSubmit(game);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const runRef = useRef<FrenzyState | null>(null);
  const movesRef = useRef<[number, number][]>([]);
  const boostsRef = useRef<number[]>([]);
  const targetRef = useRef(VIEW_W / 2);
  const keysRef = useRef({ left: false, right: false });
  const pendingBoost = useRef(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [session, setSession] = useState<ScoreSession | null>(null);
  const [result, setResult] = useState<{ score: number; ticks: number; caught: number } | null>(
    null,
  );
  const [submitted, setSubmitted] = useState(false);

  const begin = async (competitive: boolean) => {
    let s: ScoreSession | null = null;
    if (competitive) {
      s = await startSession();
      if (!s) return;
    }
    setSession(s);
    const seed = s ? s.seed : crypto.getRandomValues(new Uint32Array(1))[0]! | 0;
    runRef.current = createRun(seed);
    movesRef.current = [];
    boostsRef.current = [];
    targetRef.current = VIEW_W / 2;
    pendingBoost.current = false;
    setResult(null);
    setSubmitted(false);
    setPhase("playing");
    canvasRef.current?.focus();
  };

  /** Posición del puntero → x del canvas (el canvas se escala con CSS). */
  const aim = useCallback((clientX: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    targetRef.current = Math.round(((clientX - rect.left) / rect.width) * VIEW_W);
  }, []);

  // Teclado: ← → / A D mueven, Espacio activa el power-up.
  useEffect(() => {
    if (phase !== "playing") return;
    const set = (e: KeyboardEvent, down: boolean) => {
      if (e.code === "ArrowLeft" || e.code === "KeyA") keysRef.current.left = down;
      else if (e.code === "ArrowRight" || e.code === "KeyD") keysRef.current.right = down;
      else if (e.code === "Space" && down) pendingBoost.current = true;
      else return;
      e.preventDefault();
    };
    const onDown = (e: KeyboardEvent) => set(e, true);
    const onUp = (e: KeyboardEvent) => set(e, false);
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
      keysRef.current = { left: false, right: false };
    };
  }, [phase]);

  // Bucle de juego: ticks fijos a 60/s (igual que el verifier), dibujo en cada frame.
  useEffect(() => {
    if (phase !== "playing") return;
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    let raf = 0;
    let last = performance.now();
    let acc = 0;
    let recorded = VIEW_W / 2; // objetivo inicial de la simulación
    const frame = (now: number) => {
      const run = runRef.current!;
      acc += Math.min(250, now - last); // pestaña en segundo plano: no "saltar" el tiempo
      last = now;
      while (acc >= TICK_MS && !run.over) {
        acc -= TICK_MS;
        const keys = keysRef.current;
        if (keys.left !== keys.right) {
          targetRef.current = run.basketX + (keys.left ? -KEY_STEP : KEY_STEP);
        }
        const target = Math.max(0, Math.min(VIEW_W, Math.round(targetRef.current)));
        const t = run.tick + 1;
        if (target !== recorded) {
          movesRef.current.push([t, target]);
          recorded = target;
        }
        // Solo se registran activaciones con efecto, igual que la simulación.
        const boost = pendingBoost.current && canBoost(run);
        pendingBoost.current = false;
        if (boost) boostsRef.current.push(t);
        step(run, target, boost);
      }
      draw(ctx, run);
      if (run.over) {
        setResult({ score: scoreOf(run), ticks: run.tick, caught: run.caught });
        setPhase("over");
        return;
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [phase]);

  // Primer cuadro al montar
  useEffect(() => {
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    const demo = createRun(11);
    for (let i = 0; i < 150; i++) step(demo, VIEW_W / 2, false);
    draw(ctx, demo);
  }, []);

  const send = async () => {
    if (!result || !session) return;
    const ok = await submit(result.score, session.token, {
      moves: movesRef.current,
      boosts: boostsRef.current,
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
        onPointerMove={(e) => phase === "playing" && aim(e.clientX)}
        onPointerDown={(e) => {
          e.preventDefault();
          if (phase !== "playing") return;
          aim(e.clientX);
          pendingBoost.current = true;
        }}
        aria-label="Friendbot Frenzy: mueve la cesta con el mouse o las flechas; clic o Espacio activa el power-up"
        className="h-full max-h-full w-auto max-w-full touch-none outline-none"
      />
      {phase !== "playing" && (
        <div className="absolute inset-0 grid place-items-center bg-black/55 p-4 text-center">
          <div className="flex max-w-md flex-col items-center gap-3">
            <h2 className="font-display text-4xl font-semibold text-[#f7f3e8]">
              {phase === "over" ? "¡Se acabó la lluvia!" : game.title}
            </h2>
            {phase === "over" && result ? (
              <p className="font-mono text-lg text-[#f2d61a]">
                {result.score.toLocaleString("en-US")} pts · {result.caught} atrapados ·{" "}
                {(result.ticks / TICKS_PER_SECOND).toFixed(1)} s
              </p>
            ) : (
              <p className="font-mono text-sm text-[#f7f3e8]/80">
                45 s. Mueve la cesta con el mouse o ← →. Atrapa XLM y sacos, esquiva las
                transacciones fallidas (3 vidas). Un Friendbot carga el power-up: clic o Espacio
                para ×2 y cesta ancha.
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
const CREAM = "#f7f3e8";
const RED = "#e5484d";

function draw(ctx: CanvasRenderingContext2D, s: FrenzyState) {
  const sky = ctx.createLinearGradient(0, 0, 0, VIEW_H);
  sky.addColorStop(0, "#1b2433");
  sky.addColorStop(1, "#2e2a1c");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);

  // Estrellas fijas
  ctx.fillStyle = "rgba(247,243,232,0.35)";
  for (let i = 0; i < 40; i++) {
    const x = ((i * 2654435761) >>> 0) % VIEW_W;
    const y = ((i * 40503) >>> 0) % (BASKET_Y - 60);
    ctx.fillRect(x, y, 2, 2);
  }

  // Suelo
  ctx.fillStyle = "#26231b";
  ctx.fillRect(0, BASKET_Y + 30, VIEW_W, VIEW_H - BASKET_Y - 30);
  ctx.fillStyle = GOLD;
  ctx.fillRect(0, BASKET_Y + 30, VIEW_W, 3);

  for (const it of s.items) drawItem(ctx, it, s.tick);

  // Cesta
  const w = basketWidth(s);
  const x = s.basketX - w / 2;
  const on = boosted(s);
  if (on) {
    ctx.fillStyle = "rgba(242,214,26,0.18)";
    ctx.fillRect(x - 10, BASKET_Y - 40, w + 20, 70);
  }
  ctx.fillStyle = on ? GOLD : "#c9a227";
  ctx.beginPath();
  ctx.moveTo(x, BASKET_Y);
  ctx.lineTo(x + w, BASKET_Y);
  ctx.lineTo(x + w - 12, BASKET_Y + 28);
  ctx.lineTo(x + 12, BASKET_Y + 28);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.beginPath();
  for (let i = 1; i < 4; i++) {
    const lx = x + (w * i) / 4;
    ctx.moveTo(lx, BASKET_Y + 2);
    ctx.lineTo(lx + (i - 2) * -3, BASKET_Y + 26);
  }
  ctx.stroke();

  // HUD
  ctx.font = "bold 20px ui-monospace, monospace";
  ctx.textBaseline = "top";
  ctx.fillStyle = GOLD;
  ctx.textAlign = "left";
  ctx.fillText(`${scoreOf(s).toLocaleString("en-US")} pts`, 16, 14);
  ctx.textAlign = "right";
  const left = Math.max(0, Math.ceil((ROUND_TICKS - s.tick) / TICKS_PER_SECOND));
  ctx.fillStyle = left <= 5 ? RED : CREAM;
  ctx.fillText(`${left} s`, VIEW_W - 16, 14);
  ctx.textAlign = "left";
  ctx.fillStyle = RED;
  ctx.fillText("♥".repeat(Math.max(0, s.lives)) + "·".repeat(LIVES - Math.max(0, s.lives)), 16, 40);
  ctx.fillStyle = on ? GOLD : CREAM;
  ctx.fillText(on ? "×2 activo" : `Power-up: ${s.charges}`, 16, 66);
}

function drawItem(ctx: CanvasRenderingContext2D, it: Item, tick: number) {
  const { x, y } = it;
  ctx.lineWidth = 2;
  ctx.strokeStyle = INK;
  if (it.kind === "fail") {
    ctx.fillStyle = "#0e0e0e";
    ctx.fillRect(x - ITEM_R, y - ITEM_R, ITEM_R * 2, ITEM_R * 2);
    ctx.strokeStyle = RED;
    ctx.strokeRect(x - ITEM_R + 1, y - ITEM_R + 1, ITEM_R * 2 - 2, ITEM_R * 2 - 2);
    ctx.beginPath();
    ctx.moveTo(x - 7, y - 7);
    ctx.lineTo(x + 7, y + 7);
    ctx.moveTo(x + 7, y - 7);
    ctx.lineTo(x - 7, y + 7);
    ctx.stroke();
    return;
  }
  if (it.kind === "bot") {
    // Friendbot: cabeza de robot con antena parpadeante
    ctx.fillStyle = CREAM;
    ctx.fillRect(x - 14, y - 11, 28, 22);
    ctx.strokeRect(x - 14, y - 11, 28, 22);
    ctx.fillStyle = INK;
    ctx.fillRect(x - 8, y - 4, 5, 5);
    ctx.fillRect(x + 3, y - 4, 5, 5);
    ctx.fillRect(x - 6, y + 5, 12, 2);
    ctx.fillStyle = Math.floor(tick / 10) % 2 ? GOLD : RED;
    ctx.fillRect(x - 2, y - 19, 4, 8);
    return;
  }
  const r = it.kind === "bag" ? ITEM_R + 3 : ITEM_R - 2;
  ctx.fillStyle = GOLD;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = INK;
  ctx.font = `bold ${it.kind === "bag" ? 14 : 12}px ui-monospace, monospace`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(it.kind === "bag" ? "50" : "✦", x, y + 1);
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
}
