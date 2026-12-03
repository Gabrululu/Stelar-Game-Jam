import { describe, expect, it } from "vitest";
import { DEFAULT_RULE, maxAllowedScore, ruleFor } from "@/lib/score-rules";

describe("reglas de plausibilidad", () => {
  it("usa la regla por defecto para juegos sin regla propia", () => {
    expect(ruleFor("juego-nuevo-xyz")).toEqual(DEFAULT_RULE);
  });
  it("no permite puntos antes del mínimo y topa por segundo y total", () => {
    const r = ruleFor("anchor-wars");
    expect(maxAllowedScore(r, r.minSeconds - 1)).toBe(0);
    expect(maxAllowedScore(r, 10)).toBe(10 * r.maxPerSecond);
    expect(maxAllowedScore(r, 10_000)).toBe(r.maxScore);
  });
});
