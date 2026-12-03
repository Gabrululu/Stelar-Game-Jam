import { describe, expect, it } from "vitest";
import {
  PLAYER_W,
  PLAYER_X,
  checkReplay,
  createRun,
  replay,
  scoreOf,
  step,
  type RunState,
} from "@/games/lumen-runner/sim";

/** Bot simple: salta cuando hay un obstáculo cerca delante. */
function botWants(s: RunState): boolean {
  const front = s.distance + PLAYER_X + PLAYER_W;
  return s.obstacles.some((o) => o.x - front > 0 && o.x - front < s.speed * 7);
}

function play(seed: number, maxTicks: number) {
  const s = createRun(seed);
  const jumps: number[] = [];
  while (s.alive && s.tick < maxTicks) {
    const jump = botWants(s) && s.y === 0 && s.vy === 0;
    if (jump) jumps.push(s.tick + 1);
    step(s, jump);
  }
  return { score: scoreOf(s), ticks: s.tick, jumps, alive: s.alive };
}

describe("Lumen Runner (simulación determinista)", () => {
  it("el replay reproduce exactamente la partida jugada", () => {
    for (const seed of [1, 42, -123456, 2 ** 31 - 1]) {
      const live = play(seed, 60 * 90);
      const r = replay(seed, { jumps: live.jumps, ticks: live.ticks });
      expect(r.score).toBe(live.score);
      expect(r.ticks).toBe(live.ticks);
      expect(live.score).toBeGreaterThan(0);
    }
  });

  it("otra semilla da otro mundo (no se puede reutilizar un replay)", () => {
    const live = play(7, 60 * 60);
    const other = replay(8, { jumps: live.jumps, ticks: live.ticks });
    expect(other.score).not.toBe(live.score);
  });

  it("sin saltar, se choca con el primer obstáculo", () => {
    const r = replay(5, { jumps: [], ticks: 60 * 60 });
    expect(r.alive).toBe(false);
    expect(r.ticks).toBeLessThan(60 * 10);
  });

  it("valida la forma del replay", () => {
    expect(() => checkReplay({ jumps: [3, 2], ticks: 100 }, 1000)).toThrow();
    expect(() => checkReplay({ jumps: [1], ticks: 5000 }, 1000)).toThrow();
    expect(() => checkReplay({ jumps: [0], ticks: 100 }, 1000)).toThrow();
    expect(() => checkReplay({ jumps: [101], ticks: 100 }, 1000)).toThrow();
    expect(() =>
      checkReplay({ jumps: Array.from({ length: 50 }, (_, i) => i + 1), ticks: 100 }, 1000),
    ).toThrow();
    expect(checkReplay({ jumps: [10, 50], ticks: 100 }, 1000)).toEqual({
      jumps: [10, 50],
      ticks: 100,
    });
  });
});
