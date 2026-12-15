import type {
  AnalyzedGame,
  AnalyzedMove,
  GamePhase,
  GameResult,
  KeyMoment,
  PatternHit,
  Platform,
  PlayerColor,
  TimeClass,
} from '../contracts';

export interface KeyMomentContext {
  moment: KeyMoment;
  game: {
    id: string;
    url: string;
    platform: Platform;
    timeClass: TimeClass;
    initialTimeSec: number;
    incrementSec: number;
    playerColor: PlayerColor;
    eco: string | null;
    openingName: string | null;
    result: GameResult;
    peakPlayerWinChance: number;
  };
  phase: GamePhase;
  previousMove: AnalyzedMove | null;
}

export type DetectorFn = (ctx: KeyMomentContext) => PatternHit | null;

export interface GameClassificationResult {
  game: AnalyzedGame;
  hits: PatternHit[];
}
