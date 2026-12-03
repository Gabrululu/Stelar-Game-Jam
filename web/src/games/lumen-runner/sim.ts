/**
 * Lumen Runner: simulación determinista (60 ticks/s, solo aritmética entera).
 *
 * La misma función corre en el navegador (para jugar) y en el verifier (para reproducir la
 * partida). El servidor recibe la semilla de la sesión y la lista de ticks en que se saltó, y
 * recalcula el puntaje exacto: el puntaje no lo decide el cliente.
 */

export const TICKS_PER_SECOND = 60;
export const VIEW_W = 800;
export const VIEW_H = 300;
export const GROUND_Y = 250; // y de pantalla del suelo
export const PLAYER_X = 90;
export const PLAYER_W = 34;
export const PLAYER_H = 46;

const JUMP_V = 19;
const GRAVITY = 1;
const COIN_R = 12;
const COIN_POINTS = 50;

export interface Obstacle {
  x: number; // posición en el mundo (px)
  w: number;
  h: number;
}

export interface Coin {
  x: number;
  y: number; // altura sobre el suelo (centro)
  taken: boolean;
}

export interface RunState {
  tick: number;
  rng: number;
  distance: number; // px recorridos
  speed: number; // px por tick
  y: number; // altura sobre el suelo
  vy: number;
  coins: number;
  alive: boolean;
  nextSpawn: number; // x de mundo del próximo obstáculo
  obstacles: Obstacle[];
  pickups: Coin[];
}

export interface Replay {
  /** Ticks (ordenados, sin repetir) en que se pulsó saltar. */
  jumps: number[];
  /** Ticks jugados en total. */
  ticks: number;
}

/** mulberry32 sobre enteros de 32 bits: mismo resultado en cualquier motor JS. */
function nextRand(state: RunState): number {
  let t = (state.rng = (state.rng + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (t ^ (t >>> 14)) >>> 0;
}
const randInt = (s: RunState, min: number, max: number) => min + (nextRand(s) % (max - min + 1));

export function createRun(seed: number): RunState {
  return {
    tick: 0,
    rng: seed | 0,
    distance: 0,
    speed: 7,
    y: 0,
    vy: 0,
    coins: 0,
    alive: true,
    nextSpawn: 900,
    obstacles: [],
    pickups: [],
  };
}

export const scoreOf = (s: RunState) => Math.floor(s.distance / 10) + s.coins * COIN_POINTS;

function spawn(s: RunState) {
  // Garantiza espacio para aterrizar y volver a saltar a cualquier velocidad.
  while (s.nextSpawn < s.distance + VIEW_W + 200) {
    const w = randInt(s, 26, 58);
    const h = randInt(s, 34, 84);
    s.obstacles.push({ x: s.nextSpawn, w, h });
    const gap = s.speed * 44 + randInt(s, 0, 320);
    // Lumen flotante entre obstáculos (a veces dos).
    const coins = randInt(s, 0, 2);
    for (let i = 0; i < coins; i++) {
      s.pickups.push({
        x: s.nextSpawn + w + Math.floor((gap * (i + 1)) / (coins + 1)),
        y: randInt(s, 40, 170),
        taken: false,
      });
    }
    s.nextSpawn += w + gap;
  }
  s.obstacles = s.obstacles.filter((o) => o.x + o.w > s.distance - 50);
  s.pickups = s.pickups.filter((c) => c.x + COIN_R > s.distance - 50 && !c.taken);
}

/** Avanza un tick. `jump` = se pulsó saltar en este tick. */
export function step(s: RunState, jump: boolean): void {
  if (!s.alive) return;
  s.tick += 1;
  if (s.tick % 600 === 0 && s.speed < 15) s.speed += 1; // +1 px/tick cada 10 s

  if (jump && s.y === 0 && s.vy === 0) s.vy = JUMP_V;
  if (s.y > 0 || s.vy > 0) {
    s.y += s.vy;
    s.vy -= GRAVITY;
    if (s.y <= 0) {
      s.y = 0;
      s.vy = 0;
    }
  }
  s.distance += s.speed;
  spawn(s);

  const left = s.distance + PLAYER_X;
  const right = left + PLAYER_W;
  for (const o of s.obstacles) {
    if (o.x < right - 4 && o.x + o.w > left + 4 && s.y < o.h - 2) {
      s.alive = false;
      return;
    }
  }
  for (const c of s.pickups) {
    if (c.taken) continue;
    const cx = c.x;
    const nearX = Math.max(left, Math.min(cx, right));
    const nearY = Math.max(s.y, Math.min(c.y, s.y + PLAYER_H));
    const dx = cx - nearX;
    const dy = c.y - nearY;
    if (dx * dx + dy * dy <= COIN_R * COIN_R) {
      c.taken = true;
      s.coins += 1;
    }
  }
}

/** Valida la forma del replay (lanza Error con mensaje legible). */
export function checkReplay(r: unknown, maxTicks: number): Replay {
  const { jumps, ticks } = (r ?? {}) as Partial<Replay>;
  if (!Number.isInteger(ticks) || ticks! < 1 || ticks! > maxTicks) {
    throw new Error("Replay inválido: duración fuera de rango");
  }
  if (!Array.isArray(jumps) || jumps.length > Math.ceil(ticks! / 8)) {
    throw new Error("Replay inválido: saltos");
  }
  let prev = 0;
  for (const j of jumps) {
    if (!Number.isInteger(j) || j <= prev || j > ticks!) throw new Error("Replay inválido: saltos");
    prev = j;
  }
  return { jumps: jumps as number[], ticks: ticks! };
}

/** Reproduce una partida completa y devuelve su puntaje. */
export function replay(seed: number, r: Replay): { score: number; ticks: number; alive: boolean } {
  const s = createRun(seed);
  let k = 0;
  while (s.alive && s.tick < r.ticks) {
    const t = s.tick + 1;
    const jump = r.jumps[k] === t;
    if (jump) k += 1;
    step(s, jump);
  }
  return { score: scoreOf(s), ticks: s.tick, alive: s.alive };
}
