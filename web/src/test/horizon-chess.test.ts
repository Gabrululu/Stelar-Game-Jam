import { describe, expect, it } from "vitest";
import {
  B,
  K,
  N,
  P,
  Q,
  R,
  applyMove,
  checkReplay,
  createGame,
  legalMoves,
  play,
  replay,
  scoreOf,
  toUci,
  type ChessState,
} from "@/games/horizon-chess/sim";

/** Carga una posición FEN (para perft). */
function fromFen(fen: string): ChessState {
  const s = createGame(1);
  const [rows, turn, castle, ep] = fen.split(" ");
  const map: Record<string, number> = { p: P, n: N, b: B, r: R, q: Q, k: K };
  s.board.fill(0);
  rows!.split("/").forEach((row, i) => {
    let f = 0;
    for (const c of row) {
      if (/\d/.test(c)) f += Number(c);
      else {
        const v = map[c.toLowerCase()]!;
        s.board[(7 - i) * 8 + f] = c === c.toLowerCase() ? -v : v;
        f += 1;
      }
    }
  });
  s.turn = turn === "w" ? 1 : -1;
  s.castle =
    (castle!.includes("K") ? 1 : 0) |
    (castle!.includes("Q") ? 2 : 0) |
    (castle!.includes("k") ? 4 : 0) |
    (castle!.includes("q") ? 8 : 0);
  s.ep = ep === "-" ? -1 : ep!.charCodeAt(0) - 97 + (ep!.charCodeAt(1) - 49) * 8;
  return s;
}

function perft(s: ChessState, depth: number): number {
  if (depth === 0) return 1;
  let n = 0;
  for (const m of legalMoves(s)) n += depth === 1 ? 1 : perft(applyMove(s, m), depth - 1);
  return n;
}

/** Jugador de prueba: captura lo más valioso que pueda; si no, la primera jugada legal. */
function greedy(s: ChessState): string {
  const moves = legalMoves(s);
  let best = moves[0]!;
  let bestV = -1;
  for (const m of moves) {
    const v = Math.abs(s.board[m.to]!) * 10 + (m.promo ?? 0);
    if (v > bestV) {
      best = m;
      bestV = v;
    }
  }
  return toUci(best);
}

function playGame(seed: number) {
  let s = createGame(seed);
  const actions: string[] = [];
  while (!s.result) {
    const a = greedy(s);
    actions.push(a);
    s = play(s, a);
  }
  return { s, actions };
}

describe("Horizon Chess: reglas (perft)", () => {
  it("posición inicial", () => {
    const s = createGame(1);
    expect(perft(s, 1)).toBe(20);
    expect(perft(s, 2)).toBe(400);
    expect(perft(s, 3)).toBe(8902);
  });

  it("Kiwipete (enroques, al paso, coronaciones, clavadas)", () => {
    const s = fromFen("r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq -");
    expect(perft(s, 1)).toBe(48);
    expect(perft(s, 2)).toBe(2039);
  });

  it("posición 3 (al paso con clavada horizontal)", () => {
    const s = fromFen("8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - -");
    expect(perft(s, 1)).toBe(14);
    expect(perft(s, 2)).toBe(191);
    expect(perft(s, 3)).toBe(2812);
  });
});

describe("Horizon Chess: partida y replay", () => {
  it("el replay reproduce exactamente la partida", () => {
    for (const seed of [1, 42, -98765]) {
      const live = playGame(seed);
      const r = replay(seed, { actions: live.actions });
      expect(r.score).toBe(scoreOf(live.s));
      expect(r.result).toBe(live.s.result);
    }
  });

  it("rechaza jugadas ilegales", () => {
    const s = createGame(1);
    expect(() => play(s, "e2e5")).toThrow(/ilegal/);
    expect(() => play(s, "e7e5")).toThrow(/ilegal/);
    expect(() => play(s, "g1g3")).toThrow(/ilegal/);
  });

  it("valida la forma del replay", () => {
    expect(() => checkReplay({ actions: [] }, 100)).toThrow();
    expect(() => checkReplay({ actions: ["e2e9"] }, 100)).toThrow();
    expect(() => checkReplay({ actions: ["e7e8k"] }, 100)).toThrow();
    expect(() => checkReplay({ actions: Array(5).fill("draw") }, 4)).toThrow();
    expect(checkReplay({ actions: ["e2e4", "draw", "e7e8q"] }, 100).actions).toHaveLength(3);
  });
});
