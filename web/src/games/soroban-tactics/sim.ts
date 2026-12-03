/**
 * Soroban Tactics: táctica por turnos, simulación determinista (solo enteros).
 *
 * Tres unidades del jugador contra 5 oleadas de bugs en un tablero de 8×6 con rocas. Cada
 * unidad puede moverse y luego atacar una vez por turno; al terminar el turno actúan los
 * enemigos (IA determinista). El verifier recibe la semilla de la sesión y la lista de
 * acciones, la reproduce (una acción ilegal invalida el replay) y recalcula el puntaje.
 */

export const W = 8;
export const H = 6;
export const WAVES = 5;
export const MAX_TURNS = 40;
export const MAX_ACTIONS = 2000;
/** Ritmo máximo creíble de un humano: el verifier lo usa como "ticks por segundo". */
export const ACTIONS_PER_SECOND = 3;

export type Kind = "validator" | "oracle" | "scout" | "glitch" | "spammer" | "brute";
export type Side = "p" | "e";

export const STATS: Record<Kind, { hp: number; atk: number; move: number; range: number }> = {
  validator: { hp: 14, atk: 4, move: 2, range: 1 },
  oracle: { hp: 8, atk: 3, move: 2, range: 3 },
  scout: { hp: 9, atk: 3, move: 4, range: 1 },
  glitch: { hp: 5, atk: 2, move: 2, range: 1 },
  spammer: { hp: 4, atk: 2, move: 1, range: 3 },
  brute: { hp: 10, atk: 4, move: 1, range: 1 },
};

export interface Unit {
  id: number;
  kind: Kind;
  side: Side;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  moved: boolean;
  acted: boolean;
}

export interface TacticsState {
  rng: number;
  units: Unit[];
  rocks: number[]; // índices de celda (y * W + x)
  wave: number;
  turn: number;
  score: number;
  kills: number;
  nextId: number;
  actions: number;
  over: boolean;
  won: boolean;
  log: string[];
}

/** ["m", unidad, x, y] mover · ["a", unidad, objetivo] atacar · ["e"] terminar turno. */
export type Action = ["m", number, number, number] | ["a", number, number] | ["e"];

export interface Replay {
  actions: Action[];
}

/** mulberry32 sobre enteros de 32 bits: mismo resultado en cualquier motor JS. */
function nextRand(s: TacticsState): number {
  let t = (s.rng = (s.rng + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (t ^ (t >>> 14)) >>> 0;
}
const randInt = (s: TacticsState, min: number, max: number) =>
  min + (nextRand(s) % (max - min + 1));

export const NAMES: Record<Kind, string> = {
  validator: "Validador",
  oracle: "Oráculo",
  scout: "Scout",
  glitch: "Glitch",
  spammer: "Spammer",
  brute: "Brute",
};

export const alive = (u: Unit) => u.hp > 0;
export const unitAt = (s: TacticsState, x: number, y: number) =>
  s.units.find((u) => alive(u) && u.x === x && u.y === y);
export const isRock = (s: TacticsState, x: number, y: number) => s.rocks.includes(y * W + x);
const inside = (x: number, y: number) => x >= 0 && x < W && y >= 0 && y < H;
const blocked = (s: TacticsState, x: number, y: number) =>
  !inside(x, y) || isRock(s, x, y) || !!unitAt(s, x, y);
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const living = (s: TacticsState, side: Side) => s.units.filter((u) => alive(u) && u.side === side);

function log(s: TacticsState, line: string) {
  s.log.push(line);
  if (s.log.length > 6) s.log.shift();
}

function addUnit(s: TacticsState, kind: Kind, side: Side, x: number, y: number) {
  const { hp } = STATS[kind];
  s.units.push({ id: s.nextId++, kind, side, x, y, hp, maxHp: hp, moved: false, acted: false });
}

function spawnWave(s: TacticsState) {
  s.wave += 1;
  const count = 2 + s.wave;
  for (let i = 0; i < count; i++) {
    const r = randInt(s, 0, 99);
    const kind: Kind = s.wave >= 3 && r < 10 + s.wave * 5 ? "brute" : r < 55 ? "glitch" : "spammer";
    let placed = false;
    for (let tries = 0; tries < 20 && !placed; tries++) {
      const x = randInt(s, W - 3, W - 1);
      const y = randInt(s, 0, H - 1);
      if (!blocked(s, x, y)) {
        addUnit(s, kind, "e", x, y);
        placed = true;
      }
    }
    // Tablero lleno a la derecha: primera celda libre desde el borde.
    for (let x = W - 1; x >= 0 && !placed; x--) {
      for (let y = 0; y < H && !placed; y++) {
        if (!blocked(s, x, y)) {
          addUnit(s, kind, "e", x, y);
          placed = true;
        }
      }
    }
  }
  log(s, `Oleada ${s.wave}: ${count} bugs`);
}

export function createGame(seed: number): TacticsState {
  const s: TacticsState = {
    rng: seed | 0,
    units: [],
    rocks: [],
    wave: 0,
    turn: 1,
    score: 0,
    kills: 0,
    nextId: 1,
    actions: 0,
    over: false,
    won: false,
    log: [],
  };
  while (s.rocks.length < 5) {
    const cell = randInt(s, 2, W - 3) + randInt(s, 0, H - 1) * W;
    if (!s.rocks.includes(cell)) s.rocks.push(cell);
  }
  addUnit(s, "validator", "p", 1, 2);
  addUnit(s, "oracle", "p", 0, 3);
  addUnit(s, "scout", "p", 1, 4);
  spawnWave(s);
  return s;
}

/** Celdas alcanzables (BFS por celdas libres, sin atravesar unidades ni rocas). */
export function reachable(s: TacticsState, u: Unit): { x: number; y: number }[] {
  const seen = new Set<number>([u.y * W + u.x]);
  const out: { x: number; y: number }[] = [];
  let frontier = [{ x: u.x, y: u.y }];
  for (let d = 0; d < STATS[u.kind].move; d++) {
    const next: { x: number; y: number }[] = [];
    for (const c of frontier) {
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const x = c.x + dx;
        const y = c.y + dy;
        const k = y * W + x;
        if (seen.has(k) || blocked(s, x, y)) continue;
        seen.add(k);
        next.push({ x, y });
        out.push({ x, y });
      }
    }
    frontier = next;
  }
  return out;
}

/** Unidades rivales al alcance de `u`. */
export const targets = (s: TacticsState, u: Unit) =>
  s.units.filter((t) => alive(t) && t.side !== u.side && dist(u, t) <= STATS[u.kind].range);

export const canMove = (u: Unit) => alive(u) && !u.moved && !u.acted;
export const canAttack = (u: Unit) => alive(u) && !u.acted;

function hit(s: TacticsState, a: Unit, t: Unit) {
  t.hp = Math.max(0, t.hp - STATS[a.kind].atk);
  if (alive(t)) {
    log(s, `${NAMES[a.kind]} golpea a ${NAMES[t.kind]} (−${STATS[a.kind].atk})`);
    return;
  }
  if (t.side === "e") {
    s.kills += 1;
    s.score += 100 * s.wave;
    log(s, `${NAMES[a.kind]} elimina a ${NAMES[t.kind]} (+${100 * s.wave})`);
    if (living(s, "e").length === 0) waveCleared(s);
  } else {
    log(s, `${NAMES[t.kind]} cayó`);
    if (living(s, "p").length === 0) {
      s.over = true;
      log(s, "Derrota: la red quedó en manos de los bugs");
    }
  }
}

function waveCleared(s: TacticsState) {
  const survivors = living(s, "p");
  const bonus = 250 + 50 * survivors.length;
  s.score += bonus;
  log(s, `Oleada ${s.wave} limpia (+${bonus})`);
  if (s.wave >= WAVES) {
    const victory = 1000 + Math.max(0, MAX_TURNS - s.turn) * 25;
    s.score += victory;
    s.won = true;
    s.over = true;
    log(s, `¡Victoria! (+${victory})`);
    return;
  }
  for (const u of survivors) u.hp = Math.min(u.maxHp, u.hp + 3);
  spawnWave(s);
}

/** El objetivo preferido: menor vida, luego menor id. */
const weakest = (list: Unit[]) =>
  list.reduce((b, u) => (u.hp < b.hp || (u.hp === b.hp && u.id < b.id) ? u : b));

function enemyPhase(s: TacticsState) {
  for (const e of s.units) {
    if (s.over) return;
    if (!alive(e) || e.side !== "e") continue;
    let inRange = targets(s, e);
    if (inRange.length === 0) {
      const players = living(s, "p");
      const goal = players.reduce((b, p) =>
        dist(e, p) < dist(e, b) || (dist(e, p) === dist(e, b) && p.id < b.id) ? p : b,
      );
      let best = { x: e.x, y: e.y };
      let bestD = dist(e, goal);
      for (const c of reachable(s, e)) {
        const d = dist(c, goal);
        // Estrictamente más cerca; en empate gana la primera celda del BFS (determinista).
        if (d < bestD) {
          best = c;
          bestD = d;
        }
      }
      e.x = best.x;
      e.y = best.y;
      inRange = targets(s, e);
    }
    if (inRange.length > 0) hit(s, e, weakest(inRange));
  }
}

const playerUnit = (s: TacticsState, id: number) => {
  const u = s.units.find((x) => x.id === id);
  if (!u || u.side !== "p" || !alive(u)) throw new Error("Replay inválido: unidad no disponible");
  return u;
};

/** Aplica una acción del jugador. Lanza Error si es ilegal. */
export function applyAction(s: TacticsState, a: Action): void {
  if (s.over) throw new Error("Replay inválido: acción después del final");
  if (s.actions >= MAX_ACTIONS) throw new Error("Replay inválido: demasiadas acciones");
  if (a[0] === "m") {
    const u = playerUnit(s, a[1]);
    if (!canMove(u)) throw new Error("Replay inválido: la unidad ya se movió");
    if (!reachable(s, u).some((c) => c.x === a[2] && c.y === a[3])) {
      throw new Error("Replay inválido: movimiento fuera de alcance");
    }
    u.x = a[2];
    u.y = a[3];
    u.moved = true;
  } else if (a[0] === "a") {
    const u = playerUnit(s, a[1]);
    if (!canAttack(u)) throw new Error("Replay inválido: la unidad ya atacó");
    const t = targets(s, u).find((x) => x.id === a[2]);
    if (!t) throw new Error("Replay inválido: objetivo fuera de alcance");
    u.acted = true;
    u.moved = true;
    hit(s, u, t);
  } else {
    enemyPhase(s);
    if (!s.over) {
      s.turn += 1;
      if (s.turn > MAX_TURNS) {
        s.over = true;
        log(s, "Se acabaron los turnos");
      } else {
        for (const u of s.units) u.moved = u.acted = false;
      }
    }
  }
  s.actions += 1;
}

export const scoreOf = (s: TacticsState) => s.score;

const isInt = (n: unknown) => Number.isInteger(n);

/** Valida la forma del replay (lanza Error con mensaje legible). */
export function checkReplay(r: unknown, maxTicks: number): Replay {
  const { actions } = (r ?? {}) as Partial<Replay>;
  if (!Array.isArray(actions) || actions.length < 1)
    throw new Error("Replay inválido: sin acciones");
  if (actions.length > Math.min(MAX_ACTIONS, maxTicks)) {
    throw new Error("Replay inválido: demasiadas acciones");
  }
  for (const a of actions as unknown[]) {
    const ok =
      Array.isArray(a) &&
      ((a[0] === "e" && a.length === 1) ||
        (a[0] === "a" && a.length === 3 && isInt(a[1]) && isInt(a[2])) ||
        (a[0] === "m" &&
          a.length === 4 &&
          isInt(a[1]) &&
          isInt(a[2]) &&
          isInt(a[3]) &&
          inside(a[2] as number, a[3] as number)));
    if (!ok) throw new Error("Replay inválido: acción mal formada");
  }
  return { actions: actions as Action[] };
}

/** Reproduce una partida completa. Lanza Error si alguna acción es ilegal. */
export function replay(seed: number, r: Replay): { score: number; ticks: number; over: boolean } {
  const s = createGame(seed);
  for (const a of r.actions) applyAction(s, a);
  return { score: scoreOf(s), ticks: r.actions.length, over: s.over };
}
