/**
 * Horizon Chess: ajedrez contra la IA del hub, determinista (solo enteros).
 *
 * El jugador lleva blancas. La IA busca a 2 jugadas (su movimiento y la mejor respuesta) con
 * una evaluación entera y desempata con la semilla de la sesión. El verifier recibe la semilla
 * y las acciones del jugador (jugadas UCI como "e2e4" o "e7e8q", y "draw" para ofrecer
 * tablas), reproduce la partida —una jugada ilegal la invalida— y recalcula el puntaje.
 *
 * Casillas: índice = fila * 8 + columna (a1 = 0, h8 = 63). Piezas: + blancas, − negras.
 */

export const P = 1;
export const N = 2;
export const B = 3;
export const R = 4;
export const Q = 5;
export const K = 6;

export const MAX_PLAYER_MOVES = 80;
export const MAX_ACTIONS = 200;
/** Ritmo máximo creíble: el verifier lo usa como "ticks por segundo" (1 acción/s). */
export const ACTIONS_PER_SECOND = 1;

export type Color = 1 | -1;
export type Result = "win" | "loss" | "draw" | null;

export interface Move {
  from: number;
  to: number;
  promo: number; // 0 o pieza (N, B, R, Q)
}

export interface ChessState {
  board: Int8Array;
  turn: Color;
  castle: number; // 1 = O-O blancas, 2 = O-O-O blancas, 4 = O-O negras, 8 = O-O-O negras
  ep: number; // casilla de captura al paso (-1 si no hay)
  half: number; // regla de 50 movimientos
  rng: number;
  playerMoves: number;
  actions: number;
  captured: number; // material negro capturado por el jugador (en peones)
  seen: Map<string, number>;
  result: Result;
  reason: string;
  last: Move | null; // última jugada (de la IA tras responder)
  drawOffers: number;
}

const VALUE = [0, 100, 320, 330, 500, 900, 0];
const PAWNS = [0, 1, 3, 3, 5, 9, 0];
const PROMO_CHAR: Record<string, number> = { q: Q, r: R, b: B, n: N };
export const PROMO_LETTER = ["", "", "n", "b", "r", "q"];

const fileOf = (sq: number) => sq & 7;
const rankOf = (sq: number) => sq >> 3;
export const squareName = (sq: number) => "abcdefgh"[fileOf(sq)]! + (rankOf(sq) + 1);
export const toUci = (m: Move) =>
  squareName(m.from) + squareName(m.to) + (m.promo ? PROMO_LETTER[m.promo] : "");

/** mulberry32 sobre enteros de 32 bits: mismo resultado en cualquier motor JS. */
function nextRand(s: ChessState): number {
  let t = (s.rng = (s.rng + 0x6d2b79f5) | 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (t ^ (t >>> 14)) >>> 0;
}

const KNIGHT = [
  [1, 2],
  [2, 1],
  [2, -1],
  [1, -2],
  [-1, -2],
  [-2, -1],
  [-2, 1],
  [-1, 2],
];
const KING = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
];
const DIAG = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];
const ORTHO = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

const at = (f: number, r: number) => (f >= 0 && f < 8 && r >= 0 && r < 8 ? r * 8 + f : -1);

/** ¿`sq` está atacada por el color `by`? */
export function attacked(board: Int8Array, sq: number, by: Color): boolean {
  const f = fileOf(sq);
  const r = rankOf(sq);
  // Peones: un peón blanco en (f±1, r-1) ataca hacia arriba.
  for (const df of [-1, 1]) {
    const t = at(f + df, r - by);
    if (t >= 0 && board[t] === P * by) return true;
  }
  for (const [df, dr] of KNIGHT) {
    const t = at(f + df!, r + dr!);
    if (t >= 0 && board[t] === N * by) return true;
  }
  for (const [df, dr] of KING) {
    const t = at(f + df!, r + dr!);
    if (t >= 0 && board[t] === K * by) return true;
  }
  const ray = (dirs: number[][], a: number, b: number) => {
    for (const [df, dr] of dirs) {
      let x = f + df!;
      let y = r + dr!;
      for (let t = at(x, y); t >= 0; x += df!, y += dr!, t = at(x, y)) {
        const p = board[t]!;
        if (p === 0) continue;
        if (p === a * by || p === b * by) return true;
        break;
      }
    }
    return false;
  };
  return ray(DIAG, B, Q) || ray(ORTHO, R, Q);
}

const kingSquare = (board: Int8Array, color: Color) => board.indexOf(K * color);
export const inCheck = (board: Int8Array, color: Color) =>
  attacked(board, kingSquare(board, color), -color as Color);

/** Jugadas pseudo-legales (pueden dejar al propio rey en jaque). */
function pseudo(s: ChessState, color: Color): Move[] {
  const out: Move[] = [];
  const b = s.board;
  for (let sq = 0; sq < 64; sq++) {
    const p = b[sq]! * color;
    if (p <= 0) continue;
    const f = fileOf(sq);
    const r = rankOf(sq);
    if (p === P) {
      const push = (to: number) => {
        if (rankOf(to) === (color === 1 ? 7 : 0)) {
          for (const pr of [Q, R, B, N]) out.push({ from: sq, to, promo: pr });
        } else out.push({ from: sq, to, promo: 0 });
      };
      const one = at(f, r + color);
      if (one >= 0 && b[one] === 0) {
        push(one);
        const two = at(f, r + 2 * color);
        if (r === (color === 1 ? 1 : 6) && b[two] === 0) out.push({ from: sq, to: two, promo: 0 });
      }
      for (const df of [-1, 1]) {
        const t = at(f + df, r + color);
        if (t < 0) continue;
        if (b[t]! * color < 0 || t === s.ep) push(t);
      }
      continue;
    }
    if (p === N || p === K) {
      for (const [df, dr] of p === N ? KNIGHT : KING) {
        const t = at(f + df!, r + dr!);
        if (t >= 0 && b[t]! * color <= 0) out.push({ from: sq, to: t, promo: 0 });
      }
      if (p === K) {
        const home = color === 1 ? 4 : 60;
        const [ks, qs] = color === 1 ? [1, 2] : [4, 8];
        const enemy = -color as Color;
        if (sq === home && !attacked(b, home, enemy)) {
          if (
            s.castle & ks &&
            b[home + 1] === 0 &&
            b[home + 2] === 0 &&
            b[home + 3] === R * color &&
            !attacked(b, home + 1, enemy) &&
            !attacked(b, home + 2, enemy)
          ) {
            out.push({ from: sq, to: home + 2, promo: 0 });
          }
          if (
            s.castle & qs &&
            b[home - 1] === 0 &&
            b[home - 2] === 0 &&
            b[home - 3] === 0 &&
            b[home - 4] === R * color &&
            !attacked(b, home - 1, enemy) &&
            !attacked(b, home - 2, enemy)
          ) {
            out.push({ from: sq, to: home - 2, promo: 0 });
          }
        }
      }
      continue;
    }
    const dirs = p === B ? DIAG : p === R ? ORTHO : [...DIAG, ...ORTHO];
    for (const [df, dr] of dirs) {
      let x = f + df!;
      let y = r + dr!;
      for (let t = at(x, y); t >= 0; x += df!, y += dr!, t = at(x, y)) {
        if (b[t]! * color > 0) break;
        out.push({ from: sq, to: t, promo: 0 });
        if (b[t] !== 0) break;
      }
    }
  }
  return out;
}

/** Aplica una jugada (sin comprobar legalidad) y devuelve el estado nuevo. */
export function applyMove(s: ChessState, m: Move): ChessState {
  const b = s.board.slice();
  const color = s.turn;
  const piece = b[m.from]!;
  const kind = piece * color;
  let taken = b[m.to]!;
  b[m.to] = m.promo ? m.promo * color : piece;
  b[m.from] = 0;
  if (kind === P && m.to === s.ep) {
    const victim = m.to - 8 * color;
    taken = b[victim]!;
    b[victim] = 0;
  }
  if (kind === K && Math.abs(m.to - m.from) === 2) {
    const rookFrom = m.to > m.from ? m.from + 3 : m.from - 4;
    const rookTo = m.to > m.from ? m.from + 1 : m.from - 1;
    b[rookTo] = b[rookFrom]!;
    b[rookFrom] = 0;
  }
  let castle = s.castle;
  if (kind === K) castle &= color === 1 ? ~3 : ~12;
  for (const [sq, bit] of [
    [7, 1],
    [0, 2],
    [63, 4],
    [56, 8],
  ] as const) {
    if (m.from === sq || m.to === sq) castle &= ~bit;
  }
  return {
    ...s,
    board: b,
    turn: -color as Color,
    castle,
    ep: kind === P && Math.abs(m.to - m.from) === 16 ? (m.from + m.to) >> 1 : -1,
    half: kind === P || taken !== 0 ? 0 : s.half + 1,
    captured: color === 1 && taken !== 0 ? s.captured + PAWNS[-taken]! : s.captured,
  };
}

export function legalMoves(s: ChessState): Move[] {
  return pseudo(s, s.turn).filter((m) => !inCheck(applyMove(s, m).board, s.turn));
}

const key = (s: ChessState) => `${s.board.join(",")}|${s.turn}|${s.castle}|${s.ep}`;

export function createGame(seed: number): ChessState {
  const board = new Int8Array(64);
  const back = [R, N, B, Q, K, B, N, R];
  for (let f = 0; f < 8; f++) {
    board[f] = back[f]!;
    board[8 + f] = P;
    board[48 + f] = -P;
    board[56 + f] = -back[f]!;
  }
  const s: ChessState = {
    board,
    turn: 1,
    castle: 15,
    ep: -1,
    half: 0,
    rng: seed | 0,
    playerMoves: 0,
    actions: 0,
    captured: 0,
    seen: new Map(),
    result: null,
    reason: "",
    last: null,
    drawOffers: 0,
  };
  s.seen.set(key(s), 1);
  return s;
}

function insufficient(board: Int8Array): boolean {
  const minors: number[] = [];
  for (const p of board) {
    const k = Math.abs(p);
    if (k === P || k === R || k === Q) return false;
    if (k === N || k === B) minors.push(k);
  }
  return minors.length <= 1;
}

/** Tras una jugada: decide si la partida terminó (desde el punto de vista del que mueve). */
function settle(s: ChessState) {
  const count = (s.seen.get(key(s)) ?? 0) + 1;
  s.seen.set(key(s), count);
  if (legalMoves(s).length === 0) {
    if (inCheck(s.board, s.turn)) {
      s.result = s.turn === -1 ? "win" : "loss";
      s.reason = "Jaque mate";
    } else {
      s.result = "draw";
      s.reason = "Ahogado";
    }
  } else if (count >= 3) {
    s.result = "draw";
    s.reason = "Triple repetición";
  } else if (s.half >= 100) {
    s.result = "draw";
    s.reason = "Regla de 50 movimientos";
  } else if (insufficient(s.board)) {
    s.result = "draw";
    s.reason = "Material insuficiente";
  }
}

// ----- IA ---------------------------------------------------------------------------

/** Evaluación entera desde el punto de vista de las blancas. */
export function evaluate(board: Int8Array): number {
  let score = 0;
  for (let sq = 0; sq < 64; sq++) {
    const p = board[sq]!;
    if (p === 0) continue;
    const color = p > 0 ? 1 : -1;
    const k = p * color;
    const f = fileOf(sq);
    const r = rankOf(sq);
    const center = 7 - Math.max(Math.abs(2 * f - 7), Math.abs(2 * r - 7)); // 0..6
    let v = VALUE[k]!;
    if (k === N) v += center * 5;
    else if (k === B) v += center * 3;
    else if (k === Q) v += center;
    else if (k === P) {
      const adv = color === 1 ? r - 1 : 6 - r;
      v += adv * 6 + (f >= 2 && f <= 5 ? adv * 2 : 0);
    } else if (k === K) {
      const home = color === 1 ? r === 0 : r === 7;
      v += home ? 10 : -10;
    }
    score += v * color;
  }
  return score;
}

const MATE = 100_000;

/** Elige la jugada de la IA (negras): máximo del mínimo a 2 jugadas; empates con la semilla. */
function aiMove(s: ChessState): Move {
  const moves = legalMoves(s);
  let best = -Infinity;
  let pool: Move[] = [];
  for (const m of moves) {
    const s1 = applyMove(s, m);
    let worst = Infinity;
    let replies = 0;
    for (const r of pseudo(s1, 1)) {
      const s2 = applyMove(s1, r);
      if (inCheck(s2.board, 1)) continue;
      replies += 1;
      const v = -evaluate(s2.board);
      if (v < worst) worst = v;
      if (worst < best) break; // poda: ya es peor que la mejor (los empates se evalúan completos)
    }
    if (replies === 0) worst = inCheck(s1.board, 1) ? MATE : 0;
    if (worst > best) {
      best = worst;
      pool = [m];
    } else if (worst === best) pool.push(m);
  }
  return pool[nextRand(s) % pool.length]!;
}

// ----- Acciones del jugador -------------------------------------------------------

export type Action = string; // "e2e4", "e7e8q" o "draw"

export function parseUci(s: ChessState, uci: string): Move | undefined {
  const sq = (i: number) => uci.charCodeAt(i) - 97 + (uci.charCodeAt(i + 1) - 49) * 8;
  const from = sq(0);
  const to = sq(2);
  const promo = uci.length === 5 ? PROMO_CHAR[uci[4]!]! : 0;
  return legalMoves(s).find((m) => m.from === from && m.to === to && m.promo === promo);
}

/** Aplica una acción del jugador y la respuesta de la IA. Devuelve el estado nuevo. */
export function play(s: ChessState, action: Action): ChessState {
  if (s.result) throw new Error("Replay inválido: acción después del final");
  if (s.actions >= MAX_ACTIONS) throw new Error("Replay inválido: demasiadas acciones");
  if (action === "draw") {
    // La IA acepta tablas solo si va perdiendo por más de 1,5 peones; máximo 3 ofertas.
    const next = { ...s, actions: s.actions + 1, drawOffers: s.drawOffers + 1 };
    if (s.drawOffers >= 3) throw new Error("Replay inválido: demasiadas ofertas de tablas");
    if (-evaluate(s.board) <= -150) {
      next.result = "draw";
      next.reason = "Tablas aceptadas";
    }
    return next;
  }
  const m = parseUci(s, action);
  if (!m || s.turn !== 1) throw new Error(`Replay inválido: jugada ilegal ${action}`);
  let n = applyMove(s, m);
  n.seen = new Map(s.seen);
  n.actions = s.actions + 1;
  n.playerMoves = s.playerMoves + 1;
  n.last = m;
  settle(n);
  if (n.result) return n;
  const reply = aiMove(n);
  const seen = n.seen;
  const { playerMoves, actions } = n;
  n = applyMove(n, reply);
  n.seen = seen;
  n.playerMoves = playerMoves;
  n.actions = actions;
  n.last = reply;
  settle(n);
  if (!n.result && n.playerMoves >= MAX_PLAYER_MOVES) {
    n.result = "draw";
    n.reason = `Límite de ${MAX_PLAYER_MOVES} jugadas`;
  }
  return n;
}

/** Puntaje: victoria rápida > tablas > derrota; siempre suma el material capturado. */
export function scoreOf(s: ChessState): number {
  const material = s.captured * 10;
  if (s.result === "win") return 1000 + Math.max(0, 60 - s.playerMoves) * 20 + material;
  if (s.result === "draw") return 300 + material;
  return material; // derrota o rendición
}

const UCI = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

/** Valida la forma del replay (lanza Error con mensaje legible). */
export function checkReplay(r: unknown, maxTicks: number): { actions: Action[] } {
  const { actions } = (r ?? {}) as { actions?: unknown };
  if (!Array.isArray(actions) || actions.length < 1)
    throw new Error("Replay inválido: sin jugadas");
  if (actions.length > Math.min(MAX_ACTIONS, maxTicks)) {
    throw new Error("Replay inválido: demasiadas acciones");
  }
  for (const a of actions) {
    if (typeof a !== "string" || (a !== "draw" && !UCI.test(a))) {
      throw new Error("Replay inválido: jugada mal formada");
    }
  }
  return { actions: actions as Action[] };
}

/** Reproduce una partida completa. Lanza Error si alguna acción es ilegal. */
export function replay(
  seed: number,
  r: { actions: Action[] },
): { score: number; ticks: number; result: Result } {
  let s = createGame(seed);
  for (const a of r.actions) s = play(s, a);
  return { score: scoreOf(s), ticks: r.actions.length, result: s.result };
}
