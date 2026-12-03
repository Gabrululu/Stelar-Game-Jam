/**
 * Reglas de plausibilidad que aplica el verifier antes de co-firmar un puntaje.
 * Compartidas entre servidor (decide) y cliente (muestra el límite y genera el puntaje de la partida de prueba).
 */
export interface ScoreRule {
  /** Duración mínima de una partida (s). */
  minSeconds: number;
  /** La sesión vence a los N segundos (y el tiempo de juego se topa ahí). */
  maxSeconds: number;
  /** Puntos máximos por segundo jugado. */
  maxPerSecond: number;
  /** Tope absoluto por partida. */
  maxScore: number;
}

export const DEFAULT_RULE: ScoreRule = {
  minSeconds: 5,
  maxSeconds: 30 * 60,
  maxPerSecond: 50,
  maxScore: 100_000,
};

const RULES: Record<string, Partial<ScoreRule>> = {
  // Lumen Runner: el puntaje lo recalcula el verifier con el replay; esta regla solo acota.
  "lumen-runner": { minSeconds: 1, maxPerSecond: 400, maxScore: 1_000_000 },
  // Soroban Tactics: replay de acciones (ver src/games/soroban-tactics/sim.ts); la regla solo acota.
  "soroban-tactics": { minSeconds: 10, maxPerSecond: 50, maxScore: 20_000 },
  // Friendbot Frenzy: también con replay (rondas de 45 s); la regla solo acota.
  "friendbot-frenzy": { maxPerSecond: 500, maxScore: 50_000 },
  // Anchor Wars: replay de entradas (rondas de 60 s); la regla solo acota.
  "anchor-wars": { maxPerSecond: 30, maxScore: 5_000 },
  // Horizon Chess: replay de jugadas contra la IA; la regla solo acota.
  "horizon-chess": { minSeconds: 10, maxPerSecond: 10, maxScore: 3_000 },
};

export function ruleFor(gameId: string): ScoreRule {
  return { ...DEFAULT_RULE, ...RULES[gameId] };
}

/** Puntaje máximo aceptable tras `elapsedSeconds` de juego (0 si aún no llega al mínimo). */
export function maxAllowedScore(rule: ScoreRule, elapsedSeconds: number): number {
  if (elapsedSeconds < rule.minSeconds) return 0;
  const played = Math.min(elapsedSeconds, rule.maxSeconds);
  return Math.min(rule.maxScore, Math.floor(played * rule.maxPerSecond));
}
