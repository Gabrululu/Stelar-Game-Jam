import { describe, expect, it } from "vitest";
import {
  alive,
  applyAction,
  canAttack,
  canMove,
  checkReplay,
  createGame,
  reachable,
  replay,
  scoreOf,
  targets,
  type Action,
  type TacticsState,
  type Unit,
} from "@/games/soroban-tactics/sim";

const dist = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

/** Bot: ataca al más débil a su alcance o avanza hacia el enemigo más cercano. */
function botTurn(s: TacticsState): Action[] {
  const out: Action[] = [];
  const doAct = (a: Action) => {
    applyAction(s, a);
    out.push(a);
  };
  for (const u of s.units.filter((x) => x.side === "p")) {
    if (s.over || !alive(u)) continue;
    const enemies = s.units.filter((e) => e.side === "e" && alive(e));
    if (enemies.length === 0) break;
    if (targets(s, u).length === 0 && canMove(u)) {
      const goal = enemies.reduce((b, e) => (dist(u, e) < dist(u, b) ? e : b));
      const cells = reachable(s, u);
      const best = cells.reduce<{ x: number; y: number } | null>(
        (b, c) => (!b || dist(c, goal) < dist(b, goal) ? c : b),
        null,
      );
      if (best && dist(best, goal) < dist(u, goal)) doAct(["m", u.id, best.x, best.y]);
    }
    const t = targets(s, u);
    if (canAttack(u) && t.length > 0) {
      const w = t.reduce((b: Unit, e: Unit) => (e.hp < b.hp ? e : b));
      doAct(["a", u.id, w.id]);
    }
  }
  if (!s.over) doAct(["e"]);
  return out;
}

function play(seed: number) {
  const s = createGame(seed);
  const actions: Action[] = [];
  while (!s.over) actions.push(...botTurn(s));
  return { s, actions };
}

describe("Soroban Tactics (simulación determinista)", () => {
  it("el replay reproduce exactamente la partida jugada", () => {
    for (const seed of [1, 42, -98765, 2 ** 31 - 1]) {
      const live = play(seed);
      const r = replay(seed, { actions: live.actions });
      expect(r.score).toBe(scoreOf(live.s));
      expect(r.over).toBe(true);
      expect(live.s.kills).toBeGreaterThan(0);
    }
  });

  it("otra semilla da otro tablero: el replay no sirve (acción ilegal o puntaje distinto)", () => {
    const live = play(7);
    let other: number | null;
    try {
      other = replay(8, { actions: live.actions }).score;
    } catch {
      other = null;
    }
    expect(other).not.toBe(scoreOf(live.s));
  });

  it("rechaza acciones ilegales", () => {
    const s = createGame(3);
    const v = s.units.find((u) => u.kind === "validator")!;
    expect(() => applyAction(s, ["m", v.id, 7, 0])).toThrow(/fuera de alcance/);
    const enemy = s.units.find((u) => u.side === "e")!;
    expect(() => applyAction(s, ["m", enemy.id, 0, 0])).toThrow(/unidad/);
    expect(() => applyAction(s, ["a", v.id, enemy.id])).toThrow(/objetivo/);
    const cell = reachable(s, v)[0]!;
    applyAction(s, ["m", v.id, cell.x, cell.y]);
    expect(() => applyAction(s, ["m", v.id, v.x, v.y])).toThrow(/ya se movió/);
  });

  it("valida la forma del replay", () => {
    expect(() => checkReplay({ actions: [] }, 100)).toThrow();
    expect(() => checkReplay({ actions: [["x"]] }, 100)).toThrow();
    expect(() => checkReplay({ actions: [["m", 1, 9, 0]] }, 100)).toThrow();
    expect(() => checkReplay({ actions: [["a", 1]] }, 100)).toThrow();
    expect(() => checkReplay({ actions: Array.from({ length: 5 }, () => ["e"]) }, 4)).toThrow();
    expect(
      checkReplay({ actions: [["m", 1, 2, 2], ["a", 1, 4], ["e"]] }, 100).actions,
    ).toHaveLength(3);
  });
});
