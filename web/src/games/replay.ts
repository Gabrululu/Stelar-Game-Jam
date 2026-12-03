/**
 * Juegos cuyo puntaje recalcula el verifier a partir de un replay (semilla de la sesión +
 * entradas del jugador). Para ellos el puntaje enviado debe coincidir exactamente.
 */
import * as lumenRunner from "./lumen-runner/sim";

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
};

export const hasReplay = (gameId: string) => gameId in REPLAY_GAMES;
