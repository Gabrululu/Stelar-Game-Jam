/**
 * Friendbot Frenzy: simulación determinista (60 ticks/s, solo aritmética entera).
 *
 * Llueven XLM de testnet: la cesta los atrapa siguiendo al puntero. Las transacciones
 * fallidas quitan una vida; los Friendbots dan un power-up (×2 y cesta ancha por 5 s) que se
 * activa con clic. El verifier recibe la semilla de la sesión, los cambios de posición de la
 * cesta y los ticks en que se activó el power-up, y recalcula el puntaje exacto.
 */

export const TICKS_PER_SECOND = 60;
export const ROUND_TICKS = 45 * TICKS_PER_SECOND;
export const VIEW_W = 800;
export const VIEW_H = 450;
export const BASKET_Y = 400; // borde superior de la cesta
export const BASKET_W = 96;
export const BOOST_BASKET_W = 150;
export const ITEM_R = 15;
export const LIVES = 3;
export const BOOST_TICKS = 5 * TICKS_PER_SECOND;
export const MAX_CHARGES = 3;

const BASKET_SPEED = 16; // px por tick como máximo
const POINTS = { xlm: 10, bag: 50 } as const;

export type ItemKind = "xlm" | "bag" | "fail" | "bot";

export interface Item {
  kind: ItemKind;
  x: number; // centro
  y: number; // centro
  vy: number;
}

export interface FrenzyState {
  tick: number;
  rng: number;
  basketX: number; // centro de la cesta
  target: number;
  score: number;
  lives: number;
  charges: number;
  boostUntil: number; // tick en que termina el power-up (0 = inactivo)
  caught: number;
  nextSpawn: number; // tick del próximo objeto
  items: Item[];
  over: boolean;
}

export interface Replay {
  /** Cambios del objetivo de la cesta: [tick, x], ticks crecientes, x entre 0 y VIEW_W. */
  moves: [number, number][];
  /** Ticks (crecientes) en que se activó el power-up. */
  boosts: number[];
  /** Ticks jugados en total. */
  ticks: number;
}

/** mulberry32 sobre enteros de 32 bits: mismo resultado en cualquier motor JS. */
function nextRand(s: FrenzyState): number {
  let t = (s.rng = (s.rng + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (t ^ (t >>> 14)) >>> 0;
}
const randInt = (s: FrenzyState, min: number, max: number) => min + (nextRand(s) % (max - min + 1));

export function createRun(seed: number): FrenzyState {
  return {
    tick: 0,
    rng: seed | 0,
    basketX: VIEW_W / 2,
    target: VIEW_W / 2,
    score: 0,
    lives: LIVES,
    charges: 0,
    boostUntil: 0,
    caught: 0,
    nextSpawn: 30,
    items: [],
    over: false,
  };
}

export const scoreOf = (s: FrenzyState) => s.score;
export const boosted = (s: FrenzyState) => s.boostUntil > s.tick;
export const basketWidth = (s: FrenzyState) => (boosted(s) ? BOOST_BASKET_W : BASKET_W);
/** El power-up se puede activar (para no registrar clics sin efecto). */
export const canBoost = (s: FrenzyState) => !s.over && s.charges > 0 && !boosted(s);

function spawn(s: FrenzyState) {
  if (s.tick < s.nextSpawn) return;
  // Cada vez llueve más rápido: de ~2 a ~5 objetos por segundo.
  const level = Math.floor(s.tick / (15 * TICKS_PER_SECOND)); // 0, 1, 2
  const roll = randInt(s, 0, 99);
  const kind: ItemKind = roll < 62 ? "xlm" : roll < 76 ? "bag" : roll < 95 ? "fail" : "bot";
  s.items.push({
    kind,
    x: randInt(s, ITEM_R + 10, VIEW_W - ITEM_R - 10),
    y: -ITEM_R,
    vy: randInt(s, 3, 5) + level + (kind === "bag" ? 1 : 0),
  });
  s.nextSpawn = s.tick + randInt(s, 12, 30) - level * 4;
}

/** Avanza un tick. `target` = x a la que apunta el jugador; `boost` = activó el power-up. */
export function step(s: FrenzyState, target: number, boost: boolean): void {
  if (s.over) return;
  s.tick += 1;
  s.target = Math.max(0, Math.min(VIEW_W, target | 0));
  if (boost && s.charges > 0 && !boosted(s)) {
    s.charges -= 1;
    s.boostUntil = s.tick + BOOST_TICKS;
  }

  const dx = s.target - s.basketX;
  s.basketX += Math.max(-BASKET_SPEED, Math.min(BASKET_SPEED, dx));

  spawn(s);

  const half = Math.floor(basketWidth(s) / 2);
  const left = s.basketX - half;
  const right = s.basketX + half;
  const mult = boosted(s) ? 2 : 1;
  const kept: Item[] = [];
  for (const it of s.items) {
    const prevBottom = it.y + ITEM_R;
    it.y += it.vy;
    const bottom = it.y + ITEM_R;
    // Atrapado si cruza el borde de la cesta dentro de su ancho.
    if (prevBottom < BASKET_Y && bottom >= BASKET_Y && it.x >= left - 6 && it.x <= right + 6) {
      if (it.kind === "fail") {
        s.lives -= 1;
      } else if (it.kind === "bot") {
        s.charges = Math.min(MAX_CHARGES, s.charges + 1);
      } else {
        s.score += POINTS[it.kind] * mult;
        s.caught += 1;
      }
      continue;
    }
    if (it.y - ITEM_R < VIEW_H) kept.push(it);
  }
  s.items = kept;

  if (s.lives <= 0 || s.tick >= ROUND_TICKS) s.over = true;
}

const isTick = (t: unknown, ticks: number, prev: number) =>
  Number.isInteger(t) && (t as number) > prev && (t as number) <= ticks;

/** Valida la forma del replay (lanza Error con mensaje legible). */
export function checkReplay(r: unknown, maxTicks: number): Replay {
  const { moves, boosts, ticks } = (r ?? {}) as Partial<Replay>;
  const limit = Math.min(maxTicks, ROUND_TICKS);
  if (!Number.isInteger(ticks) || ticks! < 1 || ticks! > limit) {
    throw new Error("Replay inválido: duración fuera de rango");
  }
  if (!Array.isArray(moves) || moves.length > ticks!)
    throw new Error("Replay inválido: movimientos");
  let prev = 0;
  for (const m of moves) {
    if (
      !Array.isArray(m) ||
      m.length !== 2 ||
      !isTick(m[0], ticks!, prev) ||
      !Number.isInteger(m[1]) ||
      m[1] < 0 ||
      m[1] > VIEW_W
    ) {
      throw new Error("Replay inválido: movimientos");
    }
    prev = m[0];
  }
  if (!Array.isArray(boosts) || boosts.length > ticks!)
    throw new Error("Replay inválido: power-ups");
  prev = 0;
  for (const b of boosts) {
    if (!isTick(b, ticks!, prev)) throw new Error("Replay inválido: power-ups");
    prev = b;
  }
  return { moves: moves as [number, number][], boosts: boosts as number[], ticks: ticks! };
}

/** Reproduce una partida completa y devuelve su puntaje. */
export function replay(seed: number, r: Replay): { score: number; ticks: number; over: boolean } {
  const s = createRun(seed);
  let target = s.target;
  let m = 0;
  let b = 0;
  while (!s.over && s.tick < r.ticks) {
    const t = s.tick + 1;
    if (r.moves[m]?.[0] === t) target = r.moves[m++]![1];
    const boost = r.boosts[b] === t;
    if (boost) b += 1;
    step(s, target, boost);
  }
  return { score: scoreOf(s), ticks: s.tick, over: s.over };
}
