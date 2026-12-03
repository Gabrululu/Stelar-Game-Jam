import { describe, expect, it } from "vitest";
import {
  FP,
  KEY,
  ROUND_TICKS,
  checkReplay,
  createRun,
  replay,
  scoreOf,
  step,
  type Replay,
  type WarState,
} from "@/games/anchor-wars/sim";

/** Bot: apunta al enemigo más cercano, dispara siempre, esquiva y usa el escudo si algo se acerca. */
function botInput(s: WarState): [number, number, number] {
  let best: { x: number; y: number; d: number } | null = null;
  for (const e of s.enemies) {
    const dx = (e.x - s.x) >> 4;
    const dy = (e.y - s.y) >> 4;
    const d = dx * dx + dy * dy;
    if (!best || d < best.d) best = { x: e.x >> 4, y: e.y >> 4, d };
  }
  let mask = KEY.fire;
  if (best && best.d < 90 * 90) {
    mask |= KEY.shield;
    // Alejarse
    if (best.x > s.x / FP) mask |= KEY.left;
    else mask |= KEY.right;
  }
  return best ? [mask, best.x, best.y] : [mask, 600, 225];
}

function play(seed: number, maxTicks = ROUND_TICKS) {
  const s = createRun(seed);
  const r: Replay = { inputs: [], ticks: 0 };
  let prev = [-1, -1, -1];
  while (!s.over && s.tick < maxTicks) {
    const [m, ax, ay] = botInput(s);
    if (m !== prev[0] || ax !== prev[1] || ay !== prev[2]) {
      r.inputs.push([s.tick + 1, m, ax, ay]);
      prev = [m, ax, ay];
    }
    step(s, m, ax, ay);
  }
  r.ticks = s.tick;
  return { s, r };
}

describe("Anchor Wars (simulación determinista)", () => {
  it("el replay reproduce exactamente la partida jugada", () => {
    for (const seed of [1, 42, -98765, 2 ** 31 - 1]) {
      const live = play(seed);
      const r = replay(seed, live.r);
      expect(r.score).toBe(scoreOf(live.s));
      expect(r.ticks).toBe(live.r.ticks);
      expect(live.s.kills).toBeGreaterThan(0);
    }
  });

  it("otra semilla da otra partida (no se puede reutilizar un replay)", () => {
    const live = play(7);
    expect(replay(8, live.r).score).not.toBe(scoreOf(live.s));
  });

  it("sin hacer nada, los piratas hunden la nave antes del final", () => {
    const r = replay(3, { inputs: [], ticks: ROUND_TICKS });
    expect(r.over).toBe(true);
    expect(r.ticks).toBeLessThan(ROUND_TICKS);
    expect(r.score).toBe(0);
  });

  it("valida la forma del replay", () => {
    expect(() => checkReplay({ inputs: [], ticks: ROUND_TICKS + 1 }, 1e6)).toThrow();
    expect(() =>
      checkReplay(
        {
          inputs: [
            [2, 0, 0, 0],
            [1, 0, 0, 0],
          ],
          ticks: 100,
        },
        1e6,
      ),
    ).toThrow();
    expect(() => checkReplay({ inputs: [[1, 64, 0, 0]], ticks: 100 }, 1e6)).toThrow();
    expect(() => checkReplay({ inputs: [[1, 0, 0.5, 0]], ticks: 100 }, 1e6)).toThrow();
    expect(() => checkReplay({ inputs: [[1, 0, 99999, 0]], ticks: 100 }, 1e6)).toThrow();
    expect(checkReplay({ inputs: [[1, KEY.fire, 400, 200]], ticks: 100 }, 1e6).ticks).toBe(100);
  });
});
