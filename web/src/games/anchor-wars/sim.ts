/**
 * Anchor Wars: arena espacial, simulación determinista (60 ticks/s, solo enteros).
 *
 * Pilotas la nave de un anchor y defiendes su liquidez de los piratas de anchors rivales
 * durante 60 s. El verifier recibe la semilla de la sesión y los cambios de entrada
 * (teclas como máscara de bits + punto de mira) y recalcula el puntaje exacto.
 *
 * Posiciones en 1/16 px. Las direcciones se normalizan con `Math.sqrt` sobre enteros, que
 * IEEE 754 exige redondeado exacto: mismo resultado en el navegador y en el Worker.
 */

export const TICKS_PER_SECOND = 60;
export const ROUND_TICKS = 60 * TICKS_PER_SECOND;
export const VIEW_W = 800;
export const VIEW_H = 450;
export const FP = 16;
export const MAX_HP = 5;
export const SHIP_R = 14;
export const SHIELD_TICKS = 90;
export const SHIELD_COOLDOWN = 6 * TICKS_PER_SECOND;

/** Bits de la máscara de entrada. */
export const KEY = { up: 1, left: 2, down: 4, right: 8, fire: 16, shield: 32 } as const;

const SHIP_SPEED = 4 * FP;
const BULLET_SPEED = 11 * FP;
const BULLET_R = 4;
const FIRE_COOLDOWN = 9;
const HIT_INVULN = 45;
const ENEMY_BULLET_SPEED = 5 * FP;

export type EnemyKind = "raider" | "gunner" | "whale";

export const ENEMY: Record<EnemyKind, { hp: number; speed: number; r: number; points: number }> = {
  raider: { hp: 1, speed: 2 * FP + 8, r: 12, points: 10 },
  gunner: { hp: 2, speed: FP + 8, r: 14, points: 25 },
  whale: { hp: 6, speed: FP - 4, r: 24, points: 60 },
};

export interface Enemy {
  kind: EnemyKind;
  x: number;
  y: number;
  hp: number;
  reload: number;
}

export interface Bullet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  enemy: boolean;
}

export interface WarState {
  tick: number;
  rng: number;
  x: number;
  y: number;
  aimX: number; // px
  aimY: number;
  hp: number;
  fireCd: number;
  shieldUntil: number;
  shieldReady: number; // tick desde el que se puede volver a usar
  invulnUntil: number;
  score: number;
  kills: number;
  nextSpawn: number;
  enemies: Enemy[];
  bullets: Bullet[];
  over: boolean;
}

export interface Replay {
  /** Cambios de entrada: [tick, máscara, mira x, mira y], ticks crecientes. */
  inputs: [number, number, number, number][];
  /** Ticks jugados en total. */
  ticks: number;
}

/** mulberry32 sobre enteros de 32 bits: mismo resultado en cualquier motor JS. */
function nextRand(s: WarState): number {
  let t = (s.rng = (s.rng + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (t ^ (t >>> 14)) >>> 0;
}
const randInt = (s: WarState, min: number, max: number) => min + (nextRand(s) % (max - min + 1));

/** Vector (dx, dy) escalado a `speed` con aritmética entera. */
function toward(dx: number, dy: number, speed: number): [number, number] {
  const len = Math.floor(Math.sqrt(dx * dx + dy * dy));
  if (len === 0) return [0, 0];
  return [Math.trunc((dx * speed) / len), Math.trunc((dy * speed) / len)];
}

const near = (ax: number, ay: number, bx: number, by: number, r: number) => {
  const dx = (ax - bx) >> 4;
  const dy = (ay - by) >> 4;
  return dx * dx + dy * dy <= r * r;
};

export function createRun(seed: number): WarState {
  return {
    tick: 0,
    rng: seed | 0,
    x: (VIEW_W / 2) * FP,
    y: (VIEW_H / 2) * FP,
    aimX: VIEW_W / 2 + 100,
    aimY: VIEW_H / 2,
    hp: MAX_HP,
    fireCd: 0,
    shieldUntil: 0,
    shieldReady: 0,
    invulnUntil: 0,
    score: 0,
    kills: 0,
    nextSpawn: 60,
    enemies: [],
    bullets: [],
    over: false,
  };
}

export const scoreOf = (s: WarState) => s.score;
export const shielded = (s: WarState) => s.shieldUntil > s.tick;

function spawn(s: WarState) {
  if (s.tick < s.nextSpawn) return;
  const t = s.tick;
  const r = randInt(s, 0, 99);
  const kind: EnemyKind =
    t > 30 * TICKS_PER_SECOND && r < 10
      ? "whale"
      : t > 10 * TICKS_PER_SECOND && r < 40
        ? "gunner"
        : "raider";
  // Entra por un borde al azar.
  const edge = randInt(s, 0, 3);
  const along = randInt(s, 0, 1000);
  const x = edge === 0 ? -20 : edge === 1 ? VIEW_W + 20 : Math.floor((along * VIEW_W) / 1000);
  const y = edge === 2 ? -20 : edge === 3 ? VIEW_H + 20 : Math.floor((along * VIEW_H) / 1000);
  s.enemies.push({ kind, x: x * FP, y: y * FP, hp: ENEMY[kind].hp, reload: randInt(s, 40, 90) });
  const gap = Math.max(18, 70 - Math.floor(t / 90));
  s.nextSpawn = t + randInt(s, gap, gap + 25);
}

function damagePlayer(s: WarState) {
  if (shielded(s) || s.invulnUntil > s.tick) return;
  s.hp -= 1;
  s.invulnUntil = s.tick + HIT_INVULN;
  if (s.hp <= 0) s.over = true;
}

/** Avanza un tick con la entrada actual. */
export function step(s: WarState, mask: number, aimX: number, aimY: number): void {
  if (s.over) return;
  s.tick += 1;
  s.aimX = aimX;
  s.aimY = aimY;

  // Movimiento (diagonal un poco más lenta, sin trigonometría)
  const mx = (mask & KEY.right ? 1 : 0) - (mask & KEY.left ? 1 : 0);
  const my = (mask & KEY.down ? 1 : 0) - (mask & KEY.up ? 1 : 0);
  const sp = mx !== 0 && my !== 0 ? (SHIP_SPEED * 3) >> 2 : SHIP_SPEED;
  s.x = Math.max(SHIP_R * FP, Math.min((VIEW_W - SHIP_R) * FP, s.x + mx * sp));
  s.y = Math.max(SHIP_R * FP, Math.min((VIEW_H - SHIP_R) * FP, s.y + my * sp));

  // Escudo
  if (mask & KEY.shield && s.tick >= s.shieldReady) {
    s.shieldUntil = s.tick + SHIELD_TICKS;
    s.shieldReady = s.tick + SHIELD_COOLDOWN;
  }

  // Disparo hacia la mira
  if (s.fireCd > 0) s.fireCd -= 1;
  if (mask & KEY.fire && s.fireCd === 0) {
    const [vx, vy] = toward(aimX * FP - s.x, aimY * FP - s.y, BULLET_SPEED);
    if (vx !== 0 || vy !== 0) {
      s.bullets.push({ x: s.x, y: s.y, vx, vy, enemy: false });
      s.fireCd = FIRE_COOLDOWN;
    }
  }

  spawn(s);

  // Enemigos
  for (const e of s.enemies) {
    const st = ENEMY[e.kind];
    const dx = s.x - e.x;
    const dy = s.y - e.y;
    // Los gunners mantienen distancia (~220 px) y disparan; el resto embiste.
    const far = e.kind !== "gunner" || (dx >> 4) * (dx >> 4) + (dy >> 4) * (dy >> 4) > 220 * 220;
    const [vx, vy] = toward(dx, dy, st.speed);
    e.x += far ? vx : -(vx >> 1);
    e.y += far ? vy : -(vy >> 1);
    if (e.kind !== "raider") {
      e.reload -= 1;
      if (e.reload <= 0) {
        const [bx, by] = toward(dx, dy, ENEMY_BULLET_SPEED);
        s.bullets.push({ x: e.x, y: e.y, vx: bx, vy: by, enemy: true });
        e.reload = e.kind === "whale" ? 70 : 100;
      }
    }
    if (near(e.x, e.y, s.x, s.y, st.r + SHIP_R - 4)) {
      damagePlayer(s);
      if (e.kind !== "whale") e.hp = 0; // los pequeños se destruyen al chocar (sin puntos)
    }
  }

  // Balas
  for (const b of s.bullets) {
    b.x += b.vx;
    b.y += b.vy;
    if (b.enemy) {
      if (near(b.x, b.y, s.x, s.y, SHIP_R + BULLET_R - 2)) {
        damagePlayer(s);
        b.vx = b.vy = 0;
        b.x = -9999 * FP;
      }
      continue;
    }
    for (const e of s.enemies) {
      if (e.hp <= 0 || !near(b.x, b.y, e.x, e.y, ENEMY[e.kind].r + BULLET_R)) continue;
      e.hp -= 1;
      if (e.hp === 0) {
        s.kills += 1;
        s.score += ENEMY[e.kind].points;
      }
      b.x = -9999 * FP; // consumida
      break;
    }
  }
  const inView = (x: number, y: number, m: number) =>
    x > -m * FP && x < (VIEW_W + m) * FP && y > -m * FP && y < (VIEW_H + m) * FP;
  s.bullets = s.bullets.filter((b) => inView(b.x, b.y, 10));
  s.enemies = s.enemies.filter((e) => e.hp > 0);

  if (s.tick >= ROUND_TICKS && !s.over) {
    s.over = true;
    s.score += s.hp * 50; // bono por casco intacto al sobrevivir
  }
}

/** Valida la forma del replay (lanza Error con mensaje legible). */
export function checkReplay(r: unknown, maxTicks: number): Replay {
  const { inputs, ticks } = (r ?? {}) as Partial<Replay>;
  if (!Number.isInteger(ticks) || ticks! < 1 || ticks! > Math.min(maxTicks, ROUND_TICKS)) {
    throw new Error("Replay inválido: duración fuera de rango");
  }
  if (!Array.isArray(inputs) || inputs.length > ticks!)
    throw new Error("Replay inválido: entradas");
  let prev = 0;
  for (const i of inputs as unknown[]) {
    if (
      !Array.isArray(i) ||
      i.length !== 4 ||
      !i.every((n) => Number.isInteger(n)) ||
      i[0] <= prev ||
      i[0] > ticks! ||
      i[1] < 0 ||
      i[1] > 63 ||
      i[2] < -VIEW_W ||
      i[2] > 2 * VIEW_W ||
      i[3] < -VIEW_H ||
      i[3] > 2 * VIEW_H
    ) {
      throw new Error("Replay inválido: entradas");
    }
    prev = i[0];
  }
  return { inputs: inputs as Replay["inputs"], ticks: ticks! };
}

/** Reproduce una partida completa y devuelve su puntaje. */
export function replay(seed: number, r: Replay): { score: number; ticks: number; over: boolean } {
  const s = createRun(seed);
  let mask = 0;
  let ax = s.aimX;
  let ay = s.aimY;
  let k = 0;
  while (!s.over && s.tick < r.ticks) {
    const t = s.tick + 1;
    if (r.inputs[k]?.[0] === t) {
      [, mask, ax, ay] = r.inputs[k++]!;
    }
    step(s, mask, ax, ay);
  }
  return { score: scoreOf(s), ticks: s.tick, over: s.over };
}
