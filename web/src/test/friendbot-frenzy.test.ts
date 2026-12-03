import { describe, expect, it } from "vitest";
import {
  ROUND_TICKS,
  VIEW_W,
  canBoost,
  checkReplay,
  createRun,
  replay,
  scoreOf,
  step,
  type FrenzyState,
  type Replay,
} from "@/games/friendbot-frenzy/sim";

/** Bot: persigue el objeto bueno más bajo, evita los fallidos y usa el power-up en cuanto puede. */
function botTarget(s: FrenzyState): number {
  const good = s.items.filter((i) => i.kind !== "fail").sort((a, b) => b.y - a.y)[0];
  return good ? good.x : VIEW_W / 2;
}

function play(seed: number, maxTicks = ROUND_TICKS) {
  const s = createRun(seed);
  const r: Replay = { moves: [], boosts: [], ticks: 0 };
  let recorded = s.target;
  while (!s.over && s.tick < maxTicks) {
    const t = s.tick + 1;
    const target = Math.round(botTarget(s));
    if (target !== recorded) {
      r.moves.push([t, target]);
      recorded = target;
    }
    const boost = canBoost(s);
    if (boost) r.boosts.push(t);
    step(s, target, boost);
  }
  r.ticks = s.tick;
  return { score: scoreOf(s), replay: r, over: s.over, lives: s.lives };
}

describe("Friendbot Frenzy (simulación determinista)", () => {
  it("el replay reproduce exactamente la partida jugada", () => {
    for (const seed of [1, 42, -98765, 2 ** 31 - 1]) {
      const live = play(seed);
      const r = replay(seed, live.replay);
      expect(r.score).toBe(live.score);
      expect(r.ticks).toBe(live.replay.ticks);
      expect(live.score).toBeGreaterThan(0);
    }
  });

  it("otra semilla da otra lluvia (no se puede reutilizar un replay)", () => {
    const live = play(7);
    expect(replay(8, live.replay).score).not.toBe(live.score);
  });

  it("la ronda dura como máximo 45 s", () => {
    const r = replay(3, { moves: [], boosts: [], ticks: ROUND_TICKS });
    expect(r.ticks).toBeLessThanOrEqual(ROUND_TICKS);
    expect(r.over).toBe(true);
  });

  it("valida la forma del replay", () => {
    expect(() => checkReplay({ moves: [], boosts: [], ticks: ROUND_TICKS + 1 }, 1e6)).toThrow();
    expect(() =>
      checkReplay(
        {
          moves: [
            [2, 10],
            [1, 20],
          ],
          boosts: [],
          ticks: 100,
        },
        1e6,
      ),
    ).toThrow();
    expect(() => checkReplay({ moves: [[1, VIEW_W + 1]], boosts: [], ticks: 100 }, 1e6)).toThrow();
    expect(() => checkReplay({ moves: [[1, 10.5]], boosts: [], ticks: 100 }, 1e6)).toThrow();
    expect(() => checkReplay({ moves: [], boosts: [0], ticks: 100 }, 1e6)).toThrow();
    expect(() => checkReplay({ moves: [], boosts: [101], ticks: 100 }, 1e6)).toThrow();
    expect(checkReplay({ moves: [[1, 0]], boosts: [5], ticks: 100 }, 1e6).ticks).toBe(100);
  });
});
