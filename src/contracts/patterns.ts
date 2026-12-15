import { z } from 'zod';
import {
  PlatformSchema,
  PlayerColorSchema,
  RawEvalSchema,
  TimeClassSchema,
} from './game';

export const PatternIdSchema = z.enum([
  'HANGING_PIECE',
  'FORK',
  'PIN_OR_SKEWER',
  'FORCED_MATE',
  'EDGE_PAWN_CAPTURE',
  'OPENING_AND_KING_SAFETY',
  'TIME_MANAGEMENT',
  'ENDGAME_AND_CONVERSION',
]);
export type PatternId = z.infer<typeof PatternIdSchema>;

export const GamePhaseSchema = z.enum(['opening', 'middlegame', 'endgame']);
export type GamePhase = z.infer<typeof GamePhaseSchema>;

export const PatternSubtypeSchema = z.enum([
  'LEFT_HANGING',
  'MISSED_FREE_PIECE',
  'MISSED_FORK',
  'ALLOWED_FORK',
  'MISSED_PIN',
  'ALLOWED_PIN',
  'MISSED_SKEWER',
  'ALLOWED_SKEWER',
  'MISSED_MATE',
  'ALLOWED_MATE',
  'OUTWARD_PAWN_CAPTURE',
  'OPENING_MISTAKE',
  'DELAYED_CASTLING_EXPOSED_KING',
  'TIME_TROUBLE_BLUNDER',
  'IMPULSIVE_BLUNDER',
  'ENDGAME_TECHNIQUE_ERROR',
  'BLOWN_WINNING_POSITION',
]);
export type PatternSubtype = z.infer<typeof PatternSubtypeSchema>;

export const PatternHitSchema = z.object({
  patternId: PatternIdSchema,
  subtype: PatternSubtypeSchema,
  gameId: z.string(),
  ply: z.number().int().positive(),
  moveNumber: z.number().int().positive(),
  playerColor: PlayerColorSchema,
  phase: GamePhaseSchema,
  winLoss: z.number().min(0).max(100),
  detectorNote: z.string().min(1),
  eco: z.string().nullable().optional(),
  openingName: z.string().nullable().optional(),
  normalizedFen: z.string().optional(),
});
export type PatternHit = z.infer<typeof PatternHitSchema>;

export const CoachingExampleSchema = z.object({
  exampleId: z.string().min(1),
  gameId: z.string(),
  gameUrl: z.string().url(),
  ply: z.number().int().positive(),
  moveNumber: z.number().int().positive(),
  playerColor: PlayerColorSchema,
  fenBefore: z.string(),
  fenAfter: z.string(),
  playedUci: z.string(),
  playedSan: z.string(),
  bestUci: z.string(),
  bestSan: z.string(),
  bestPvSan: z.array(z.string()),
  refutationPvSan: z.array(z.string()),
  evalBefore: RawEvalSchema,
  evalAfter: RawEvalSchema,
  winLoss: z.number().min(0).max(100),
  clockRemainingSec: z.number().nonnegative().nullable(),
  detectorNote: z.string(),
});
export type CoachingExample = z.infer<typeof CoachingExampleSchema>;

export const ColorRecordSchema = z.object({
  games: z.number().int().nonnegative(),
  wins: z.number().int().nonnegative(),
  draws: z.number().int().nonnegative(),
  losses: z.number().int().nonnegative(),
  avgWinLossPerMove: z.number().nonnegative(),
});
export type ColorRecord = z.infer<typeof ColorRecordSchema>;

export const PhaseBucketSchema = z.object({
  movesCount: z.number().int().nonnegative(),
  avgWinLoss: z.number().nonnegative(),
  inaccuracies: z.number().int().nonnegative(),
  mistakes: z.number().int().nonnegative(),
  blunders: z.number().int().nonnegative(),
  totalWinLoss: z.number().nonnegative(),
});
export type PhaseBucket = z.infer<typeof PhaseBucketSchema>;

export const OpeningWeaknessSchema = z.object({
  eco: z.string(),
  openingName: z.string(),
  normalizedFen: z.string().nullable(),
  gamesCount: z.number().int().positive(),
  mistakesCount: z.number().int().positive(),
  avgWinLoss: z.number().nonnegative(),
  totalWinLossImpact: z.number().nonnegative(),
  example: CoachingExampleSchema,
});
export type OpeningWeakness = z.infer<typeof OpeningWeaknessSchema>;

export const RankedPatternSchema = z.object({
  patternId: PatternIdSchema,
  labelFr: z.string(),
  occurrences: z.number().int().positive(),
  gamesAffected: z.number().int().positive(),
  frequencyPerGame: z.number().nonnegative(),
  totalWinLossImpact: z.number().nonnegative(),
  avgWinLossPerHit: z.number().nonnegative(),
  subtypes: z.record(z.string(), z.number().int().nonnegative()),
  examples: z.array(CoachingExampleSchema).min(1).max(3),
});
export type RankedPattern = z.infer<typeof RankedPatternSchema>;

export const AggregatedReportPayloadSchema = z.object({
  playerMeta: z.object({
    username: z.string().min(1),
    platform: PlatformSchema,
    timeClass: TimeClassSchema,
    gamesAnalyzed: z.number().int().positive(),
    whiteRecord: ColorRecordSchema,
    blackRecord: ColorRecordSchema,
    averageRating: z.number().int().nonnegative().nullable(),
  }),
  phaseStats: z.object({
    overall: z.object({
      opening: PhaseBucketSchema,
      middlegame: PhaseBucketSchema,
      endgame: PhaseBucketSchema,
    }),
    white: z.object({
      opening: PhaseBucketSchema,
      middlegame: PhaseBucketSchema,
      endgame: PhaseBucketSchema,
    }),
    black: z.object({
      opening: PhaseBucketSchema,
      middlegame: PhaseBucketSchema,
      endgame: PhaseBucketSchema,
    }),
  }),
  timeStats: z.object({
    gamesWithClocks: z.number().int().nonnegative(),
    zeitnotMoves: z.number().int().nonnegative(),
    zeitnotBlunders: z.number().int().nonnegative(),
    zeitnotBlunderRatePct: z.number().nonnegative(),
    normalTimeMoves: z.number().int().nonnegative(),
    normalTimeBlunders: z.number().int().nonnegative(),
    normalTimeBlunderRatePct: z.number().nonnegative(),
    impulsiveBlunders: z.number().int().nonnegative(),
  }),
  conversionStats: z.object({
    winningPositionsReached: z.number().int().nonnegative(),
    winningPositionsConverted: z.number().int().nonnegative(),
    winningPositionsBlown: z.number().int().nonnegative(),
    conversionRatePct: z.number().nonnegative(),
  }),
  openingWeaknesses: z.array(OpeningWeaknessSchema).max(5),
  rankedPatterns: z.array(RankedPatternSchema),
});
export type AggregatedReportPayload = z.infer<typeof AggregatedReportPayloadSchema>;
