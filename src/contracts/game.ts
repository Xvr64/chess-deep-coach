import { z } from 'zod';

export const PlatformSchema = z.enum(['chesscom', 'lichess']);
export type Platform = z.infer<typeof PlatformSchema>;

export const TimeClassSchema = z.enum(['bullet', 'blitz', 'rapid', 'classical']);
export type TimeClass = z.infer<typeof TimeClassSchema>;

export const AnalysisScopeSchema = z.enum([
  'last_50',
  'last_100',
  'last_3_months',
  'all_time',
]);
export type AnalysisScope = z.infer<typeof AnalysisScopeSchema>;

export const PlayerColorSchema = z.enum(['white', 'black']);
export type PlayerColor = z.infer<typeof PlayerColorSchema>;

export const GameResultSchema = z.enum(['win', 'loss', 'draw']);
export type GameResult = z.infer<typeof GameResultSchema>;

/**
 * Score is ALWAYS normalized to White's perspective:
 * positive cp/mate favors White; negative favors Black.
 */
export const RawEvalSchema = z.object({
  cp: z.number().nullable(),
  mate: z.number().int().nullable(),
  depth: z.number().int().nonnegative().optional(),
  bestUci: z.string().optional(),
  pvUci: z.array(z.string()).optional(),
});
export type RawEval = z.infer<typeof RawEvalSchema>;

export const NormalizedMoveSchema = z.object({
  ply: z.number().int().positive(),
  moveNumber: z.number().int().positive(),
  color: PlayerColorSchema,
  san: z.string().min(1),
  uci: z.string().min(4),
  fenBefore: z.string().min(10),
  fenAfter: z.string().min(10),
  clockRemainingSec: z.number().nonnegative().nullable(),
  timeSpentSec: z.number().nonnegative().nullable(),
  precomputedEvalAfter: RawEvalSchema.nullable(),
});
export type NormalizedMove = z.infer<typeof NormalizedMoveSchema>;

export const NormalizedGameSchema = z.object({
  id: z.string().min(1),
  platform: PlatformSchema,
  url: z.string().url(),
  playedAt: z.string(),
  timeClass: TimeClassSchema,
  initialTimeSec: z.number().nonnegative(),
  incrementSec: z.number().nonnegative(),
  playerColor: PlayerColorSchema,
  playerRating: z.number().int().nonnegative().nullable(),
  opponentRating: z.number().int().nonnegative().nullable(),
  opponentUsername: z.string(),
  result: GameResultSchema,
  termination: z.string(),
  eco: z.string().nullable(),
  openingName: z.string().nullable(),
  pgn: z.string(),
  moves: z.array(NormalizedMoveSchema),
  hasPrecomputedEvals: z.boolean(),
});
export type NormalizedGame = z.infer<typeof NormalizedGameSchema>;

export const AnalysisVolumeSchema = z.union([
  z.literal(30),
  z.literal(50),
  z.literal(100),
]);
export type AnalysisVolume = z.infer<typeof AnalysisVolumeSchema>;

export interface FetchGamesRequest {
  platform: Platform;
  username: string;
  timeClass: TimeClass;
  scope?: AnalysisScope;
  limit?: number;
  onProgress?: (fetchedCount: number, message: string) => void;
  shouldStopEarly?: () => boolean;
  signal?: AbortSignal;
}
