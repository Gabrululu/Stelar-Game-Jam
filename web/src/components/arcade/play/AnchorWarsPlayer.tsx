import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Play, RotateCcw, Trophy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatFee, onchain, type Game } from "@/lib/arcade-store";
import {
  ENEMY,
  FP,
  KEY,
  MAX_HP,
  ROUND_TICKS,
  SHIP_R,
  TICKS_PER_SECOND,
  VIEW_H,
  VIEW_W,
  createRun,
  scoreOf,
  shielded,
  step,
  type WarState,
} from "@/games/anchor-wars/sim";
import type { ScoreSession } from "@/services/stellarAdapter";
import { useScoreSubmit } from "./useScoreSubmit";

type Phase = "idle" | "playing" | "over";

const TICK_MS = 1000 / TICKS_PER_SECOND;

const KEYMAP: Record<string, number> = {
  KeyW: KEY.up,
  ArrowUp: KEY.up,
  KeyA: KEY.left,
  ArrowLeft: KEY.left,
  KeyS: KEY.down,
  ArrowDown: KEY.down,
  KeyD: KEY.right,
  ArrowRight: KEY.right,
  KeyQ: KEY.shield,
  Space: KEY.fire,
};

/**
 * Anchor Wars jugable. Con wallet y verifier, la partida usa la semilla de la sesión y al final
 * se envía el replay (cambios de teclas y mira): el verifier recalcula el puntaje.
 * En pantallas táctiles, mantener el dedo apunta, dispara y acerca la nave.
 */
export function AnchorWarsPlayer({ game }: { game: Game }) {
  const chain = onchain(game);
  const { wallet, busy, startSession, submit } = useScoreSubmit(game);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const runRef = useRef<WarState | null>(null);
  const inputsRef = useRef<[number, number, number, number][]>([]);
  const keysRef = useRef(0);
  /** Teclas pulsadas desde el último tick: un toque rápido cuenta al menos un tick. */
  const tappedRef = useRef(0);
  const pointerRef = useRef({ x: VIEW_W / 2 + 100, y: VIEW_H / 2, down: false, touch: false });
  const [phase, setPhase] = useState<Phase>("idle");
  const [session, setSession] = useState<ScoreSession | null>(null);
  const [result, setResult] = useState<{ score: number; ticks: number; kills: number } | null>(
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
    inputsRef.current = [];
    keysRef.current = 0;
    tappedRef.current = 0;
    pointerRef.current = { x: VIEW_W / 2 + 100, y: VIEW_H / 2, down: false, touch: false };
    setResult(null);
    setSubmitted(false);
    setPhase("playing");
    canvasRef.current?.focus();
  };

  const aim = useCallback((e: { clientX: number; clientY: number }) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    pointerRef.current.x = Math.round(((e.clientX - rect.left) / rect.width) * VIEW_W);
    pointerRef.current.y = Math.round(((e.clientY - rect.top) / rect.height) * VIEW_H);
  }, []);

  // Teclado
  useEffect(() => {
    if (phase !== "playing") return;
    const set = (e: KeyboardEvent, down: boolean) => {
      const bit = KEYMAP[e.code];
      if (!bit) return;
      e.preventDefault();
      if (down) tappedRef.current |= bit;
      keysRef.current = down ? keysRef.current | bit : keysRef.current & ~bit;
    };
    const onDown = (e: KeyboardEvent) => set(e, true);
    const onUp = (e: KeyboardEvent) => set(e, false);
    const onBlur = () => {
      keysRef.current = 0;
      pointerRef.current.down = false;
    };
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("blur", onBlur);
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
    let prev = [0, -1, -1]; // fuerza el primer registro
    const frame = (now: number) => {
      const run = runRef.current!;
      acc += Math.min(250, now - last); // pestaña en segundo plano: no "saltar" el tiempo
      last = now;
      while (acc >= TICK_MS && !run.over) {
        acc -= TICK_MS;
        const p = pointerRef.current;
        let mask = keysRef.current | tappedRef.current;
        tappedRef.current = 0;
        if (p.down) mask |= KEY.fire;
        if (p.down && p.touch) {
          // Táctil: la nave se acerca al dedo (con zona muerta).
          const dx = p.x - (run.x >> 4);
          const dy = p.y - (run.y >> 4);
          if (dx > 24) mask |= KEY.right;
          if (dx < -24) mask |= KEY.left;
          if (dy > 24) mask |= KEY.down;
          if (dy < -24) mask |= KEY.up;
        }
        const ax = Math.max(-VIEW_W, Math.min(2 * VIEW_W, p.x));
        const ay = Math.max(-VIEW_H, Math.min(2 * VIEW_H, p.y));
        const t = run.tick + 1;
        if (mask !== prev[0] || ax !== prev[1] || ay !== prev[2]) {
          inputsRef.current.push([t, mask, ax, ay]);
          prev = [mask, ax, ay];
        }
        step(run, mask, ax, ay);
      }
      draw(ctx, run);
      if (run.over) {
        setResult({ score: scoreOf(run), ticks: run.tick, kills: run.kills });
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
    const demo = createRun(5);
    for (let i = 0; i < 400; i++) step(demo, i % 40 < 20 ? KEY.fire : KEY.fire | KEY.up, 620, 120);
    draw(ctx, demo);
  }, []);

  const send = async () => {
    if (!result || !session) return;
    const ok = await submit(result.score, session.token, {
      inputs: inputsRef.current,
      ticks: result.ticks,
    });
    if (ok) setSubmitted(true);
  };

  const competitive = Boolean(wallet && chain?.verifier);

  return (
    <div className="relative flex h-full w-full items-center justify-center bg-[#0b0b12]">
      <canvas
        ref={canvasRef}
        width={VIEW_W}
        height={VIEW_H}
        tabIndex={0}
        onContextMenu={(e) => e.preventDefault()}
        onPointerMove={(e) => phase === "playing" && aim(e)}
        onPointerDown={(e) => {
          if (phase !== "playing") return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          aim(e);
          pointerRef.current.down = true;
          tappedRef.current |= KEY.fire;
          pointerRef.current.touch = e.pointerType !== "mouse";
        }}
        onPointerUp={() => (pointerRef.current.down = false)}
        onPointerCancel={() => (pointerRef.current.down = false)}
        aria-label="Anchor Wars: WASD o flechas para pilotar, apunta con el mouse, clic o Espacio dispara, Q escudo"
        className="h-full max-h-full w-auto max-w-full cursor-crosshair touch-none outline-none"
      />
      {phase !== "playing" && (
        <div className="absolute inset-0 grid place-items-center bg-black/60 p-4 text-center">
          <div className="flex max-w-md flex-col items-center gap-3">
            <h2 className="font-display text-4xl font-semibold text-[#f7f3e8]">
              {phase === "over"
                ? result && result.ticks >= ROUND_TICKS
                  ? "¡Ruta asegurada!"
                  : "Nave hundida"
                : game.title}
            </h2>
            {phase === "over" && result ? (
              <p className="font-mono text-lg text-[#f2d61a]">
                {result.score.toLocaleString("en-US")} pts · {result.kills} piratas ·{" "}
                {(result.ticks / TICKS_PER_SECOND).toFixed(1)} s
              </p>
            ) : (
              <p className="font-mono text-sm text-[#f7f3e8]/80">
                60 s defendiendo tu anchor. WASD / flechas pilotan, el mouse apunta, clic o Espacio
                dispara, Q activa el escudo (cada 6 s). Sobrevive con el casco entero para el bono.
                {chain ? ` · ${formatFee(chain.feeXlm)} por partida` : ""}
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
const CREAM = "#f7f3e8";
const RED = "#e5484d";
const CYAN = "#5ad1e6";

function draw(ctx: CanvasRenderingContext2D, s: WarState) {
  ctx.fillStyle = "#0b0b12";
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);

  // Estrellas con paralaje lento
  for (let i = 0; i < 70; i++) {
    const sx = (((i * 2654435761) >>> 0) % VIEW_W) - ((s.tick * (1 + (i % 3))) >> 2);
    const x = ((sx % VIEW_W) + VIEW_W) % VIEW_W;
    const y = ((i * 40503) >>> 0) % VIEW_H;
    ctx.fillStyle = i % 3 === 0 ? "rgba(247,243,232,0.6)" : "rgba(247,243,232,0.25)";
    ctx.fillRect(x, y, i % 3 === 0 ? 2 : 1, i % 3 === 0 ? 2 : 1);
  }

  // Balas
  for (const b of s.bullets) {
    ctx.fillStyle = b.enemy ? RED : GOLD;
    ctx.beginPath();
    ctx.arc(b.x / FP, b.y / FP, b.enemy ? 4 : 3, 0, Math.PI * 2);
    ctx.fill();
  }

  // Enemigos
  for (const e of s.enemies) {
    const x = e.x / FP;
    const y = e.y / FP;
    const r = ENEMY[e.kind].r;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.atan2(s.y - e.y, s.x - e.x));
    ctx.strokeStyle = RED;
    ctx.lineWidth = 2;
    ctx.fillStyle = e.kind === "whale" ? "#3a1518" : "#1d0f12";
    ctx.beginPath();
    if (e.kind === "raider") {
      ctx.moveTo(r, 0);
      ctx.lineTo(-r, -r * 0.8);
      ctx.lineTo(-r * 0.4, 0);
      ctx.lineTo(-r, r * 0.8);
    } else if (e.kind === "gunner") {
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
    } else {
      ctx.ellipse(0, 0, r, r * 0.65, 0, 0, Math.PI * 2);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    if (e.kind !== "raider") {
      ctx.fillStyle = RED;
      ctx.fillRect(r - 6, -2, 8, 4); // cañón
    }
    ctx.restore();
    if (e.kind === "whale") {
      ctx.fillStyle = "rgba(0,0,0,0.6)";
      ctx.fillRect(x - r, y - r - 8, r * 2, 3);
      ctx.fillStyle = RED;
      ctx.fillRect(x - r, y - r - 8, (r * 2 * e.hp) / ENEMY.whale.hp, 3);
    }
  }

  // Nave del jugador (parpadea si es invulnerable)
  const px = s.x / FP;
  const py = s.y / FP;
  const blink = s.invulnUntil > s.tick && Math.floor(s.tick / 4) % 2 === 0;
  if (!blink && s.hp > 0) {
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(Math.atan2(s.aimY - py, s.aimX - px));
    ctx.fillStyle = GOLD;
    ctx.strokeStyle = "#141414";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(SHIP_R + 4, 0);
    ctx.lineTo(-SHIP_R, -SHIP_R + 2);
    ctx.lineTo(-SHIP_R + 6, 0);
    ctx.lineTo(-SHIP_R, SHIP_R - 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Ancla
    ctx.strokeStyle = "#141414";
    ctx.beginPath();
    ctx.moveTo(-2, -5);
    ctx.lineTo(-2, 5);
    ctx.moveTo(-6, 3);
    ctx.quadraticCurveTo(-2, 8, 2, 3);
    ctx.stroke();
    ctx.restore();
  }
  if (shielded(s)) {
    ctx.strokeStyle = CYAN;
    ctx.lineWidth = 3;
    ctx.globalAlpha = 0.5 + 0.3 * Math.sin(s.tick / 4);
    ctx.beginPath();
    ctx.arc(px, py, SHIP_R + 10, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // Mira
  ctx.strokeStyle = "rgba(242,214,26,0.7)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(s.aimX, s.aimY, 8, 0, Math.PI * 2);
  ctx.moveTo(s.aimX - 12, s.aimY);
  ctx.lineTo(s.aimX + 12, s.aimY);
  ctx.moveTo(s.aimX, s.aimY - 12);
  ctx.lineTo(s.aimX, s.aimY + 12);
  ctx.stroke();

  // HUD
  ctx.font = "bold 20px ui-monospace, monospace";
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  ctx.fillStyle = GOLD;
  ctx.fillText(`${scoreOf(s).toLocaleString("en-US")} pts`, 16, 14);
  ctx.fillStyle = RED;
  ctx.fillText("♥".repeat(Math.max(0, s.hp)) + "·".repeat(MAX_HP - Math.max(0, s.hp)), 16, 40);
  const ready = s.tick >= s.shieldReady;
  ctx.fillStyle = shielded(s) ? CYAN : ready ? CREAM : "rgba(247,243,232,0.45)";
  ctx.fillText(
    shielded(s)
      ? "Escudo activo"
      : ready
        ? "Escudo listo (Q)"
        : `Escudo ${Math.ceil((s.shieldReady - s.tick) / TICKS_PER_SECOND)} s`,
    16,
    66,
  );
  ctx.textAlign = "right";
  const left = Math.max(0, Math.ceil((ROUND_TICKS - s.tick) / TICKS_PER_SECOND));
  ctx.fillStyle = left <= 5 ? RED : CREAM;
  ctx.fillText(`${left} s`, VIEW_W - 16, 14);
  ctx.textAlign = "left";
}
