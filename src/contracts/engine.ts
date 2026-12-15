import { z } from 'zod';
import { NormalizedGameSchema, NormalizedMoveSchema, RawEvalSchema } from './game';

export const ENGINE_VERSION = 'sf19-lite-d11-d16-mpv3-v1' as const;

export const MoveSeveritySchema = z.enum(['ok', 'inaccuracy', 'mistake', 'blunder']);
export type MoveSeverity = z.infer<typeof MoveSeveritySchema>;

export const PvLineSchema = z.object({
  multipv: z.number().int().positive(),
  depth: z.number().int().nonnegative(),
  cp: z.number().nullable(),
  mate: z.number().int().nullable(),
  pvUci: z.array(z.string()),
  pvSan: z.array(z.string()),
});
export type PvLine = z.infer<typeof PvLineSchema>;

export const AnalyzedMoveSchema = NormalizedMoveSchema.extend({
  evalBefore: RawEvalSchema,
  evalAfter: RawEvalSchema,
  playerWinBefore: z.number().min(0).max(100),
  playerWinAfter: z.number().min(0).max(100),
  winLoss: z.number().min(0).max(100),
  severity: MoveSeveritySchema,
  evalSource: z.enum(['lichess', 'stockfish-pass1', 'stockfish-pass2']),
});
export type AnalyzedMove = z.infer<typeof AnalyzedMoveSchema>;

export const KeyMomentSchema = z.object({
  gameId: z.string(),
  ply: z.number().int().positive(),
  moveNumber: z.number().int().positive(),
  playerColor: z.enum(['white', 'black']),
  fenBefore: z.string(),
  fenAfter: z.string(),
  playedUci: z.string(),
  playedSan: z.string(),
  bestUci: z.string(),
  bestSan: z.string(),
  evalBefore: RawEvalSchema,
  evalAfter: RawEvalSchema,
  playerWinBefore: z.number().min(0).max(100),
  playerWinAfter: z.number().min(0).max(100),
  winLoss: z.number().min(0).max(100),
  severity: MoveSeveritySchema,
  bestLines: z.array(PvLineSchema).min(1),
  refutationLines: z.array(PvLineSchema),
  bestSecondGapWin: z.number().nonnegative().nullable(),
  clockRemainingSec: z.number().nonnegative().nullable(),
  timeSpentSec: z.number().nonnegative().nullable(),
});
export type KeyMoment = z.infer<typeof KeyMomentSchema>;

export const AnalyzedGameSchema = NormalizedGameSchema.extend({
  engineVersion: z.string(),
  analyzedAt: z.string(),
  analyzedMoves: z.array(AnalyzedMoveSchema),
  keyMoments: z.array(KeyMomentSchema),
  peakPlayerWinChance: z.number().min(0).max(100),
  avgWinLoss: z.number().nonnegative(),
});
export type AnalyzedGame = z.infer<typeof AnalyzedGameSchema>;

export const PipelineStageSchema = z.enum([
  'idle',
  'fetching',
  'indexing',
  'investigating',
  'cache_check',
  'pass1',
  'pass2',
  'telemetry',
  'detecting',
  'coaching',
  'done',
  'error',
  'cancelled',
]);
export type PipelineStage = z.infer<typeof PipelineStageSchema>;

export const AnalysisProgressSchema = z.object({
  stage: PipelineStageSchema,
  message: z.string(),
  gamesFetched: z.number().int().nonnegative(),
  gamesTarget: z.number().int().nonnegative(),
  gamesIndexed: z.number().int().nonnegative().optional(),
  investigationTrackTitles: z.array(z.string()).optional(),
  cachedCount: z.number().int().nonnegative(),
  reusedLichessCount: z.number().int().nonnegative(),
  pass1DoneGames: z.number().int().nonnegative(),
  pass1TotalGames: z.number().int().nonnegative(),
  pass2DoneMoments: z.number().int().nonnegative(),
  pass2TotalMoments: z.number().int().nonnegative(),
  activeWorkers: z.number().int().nonnegative(),
  poolSize: z.number().int().nonnegative(),
});
export type AnalysisProgress = z.infer<typeof AnalysisProgressSchema>;
