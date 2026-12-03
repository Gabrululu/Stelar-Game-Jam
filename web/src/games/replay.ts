/**
 * Juegos cuyo puntaje recalcula el verifier a partir de un replay (semilla de la sesión +
 * entradas del jugador). Para ellos el puntaje enviado debe coincidir exactamente.
 */
import * as anchorWars from "./anchor-wars/sim";
import * as friendbotFrenzy from "./friendbot-frenzy/sim";
import * as horizonChess from "./horizon-chess/sim";
import * as lumenRunner from "./lumen-runner/sim";
import * as sorobanTactics from "./soroban-tactics/sim";

export interface ReplayGame {
  ticksPerSecond: number;
  check: (replay: unknown, maxTicks: number) => unknown;
  score: (seed: number, replay: never) => { score: number; ticks: number };
}

export const REPLAY_GAMES: Record<string, ReplayGame> = {
  "lumen-runner": {
    ticksPerSecond: lumenRunner.TICKS_PER_SECOND,
    check: lumenRunner.checkReplay,
    score: lumenRunner.replay as ReplayGame["score"],
  },
  "friendbot-frenzy": {
    ticksPerSecond: friendbotFrenzy.TICKS_PER_SECOND,
    check: friendbotFrenzy.checkReplay,
    score: friendbotFrenzy.replay as ReplayGame["score"],
  },
  "anchor-wars": {
    ticksPerSecond: anchorWars.TICKS_PER_SECOND,
    check: anchorWars.checkReplay,
    score: anchorWars.replay as ReplayGame["score"],
  },
  // Por turnos: "ticks" = acciones; como máximo 3 por segundo de sesión.
  "soroban-tactics": {
    ticksPerSecond: sorobanTactics.ACTIONS_PER_SECOND,
    check: sorobanTactics.checkReplay,
    score: sorobanTactics.replay as ReplayGame["score"],
  },
  // Ajedrez contra la IA: "ticks" = acciones; como máximo 1 por segundo de sesión.
  "horizon-chess": {
    ticksPerSecond: horizonChess.ACTIONS_PER_SECOND,
    check: horizonChess.checkReplay,
    score: horizonChess.replay as ReplayGame["score"],
  },
};

export const hasReplay = (gameId: string) => gameId in REPLAY_GAMES;
