import { z } from 'zod';
import { PlayerColorSchema, RawEvalSchema } from './game';
import { InvestigationPlanSchema, NeutralMacroIndexSchema } from './investigation';
import { GamePhaseSchema } from './patterns';

export const MoveNatureSchema = z.enum([
  'capture',
  'trade_initiated',
  'pawn_push_center',
  'pawn_push_flank',
  'check',
  'castling',
  'retreat',
  'advance',
  'quiet',
]);
export type MoveNature = z.infer<typeof MoveNatureSchema>;

export const ScoreContextSchema = z.enum(['winning', 'balanced', 'defending']);
export type ScoreContext = z.infer<typeof ScoreContextSchema>;

export const BoardStateDiffSchema = z.object({
  playedPvMaterialDelta: z.number(),
  bestPvMaterialDelta: z.number(),
  bishopPairLost: z.boolean(),
  bishopPairKeptInBest: z.boolean(),
  queenTradeInitiated: z.boolean(),
  queenTradeAvoidedInBest: z.boolean(),
  minorTradeInitiated: z.boolean(),
  playerIsolatedPawnsDelta: z.number().int(),
  playerDoubledPawnsDelta: z.number().int(),
  opponentIsolatedPawnsRepaired: z.boolean(),
  playerPassedPawnsDelta: z.number().int(),
  centerControlDelta: z.number().int(),
  playerMobilityDelta: z.number().int(),
  opponentMobilityDelta: z.number().int(),
  undevelopedMinorsCount: z.number().int().nonnegative(),
  knightOnRim: z.boolean(),
  rooksOnOpenFileDelta: z.number().int(),
  rooksOn7thRankDelta: z.number().int(),
  playerCastledInPlayed: z.boolean(),
  playerCastledInBest: z.boolean(),
  kingPawnShieldDelta: z.number().int(),
  kingOpenFilesNearPlayerDelta: z.number().int(),
  kingRingPressureDelta: z.number().int(),
});
export type BoardStateDiff = z.infer<typeof BoardStateDiffSchema>;

export const CriticalMomentTelemetrySchema = z.object({
  exampleId: z.string().min(1),
  gameId: z.string(),
  gameUrl: z.string().url(),
  trackIds: z.array(z.string()),
  ply: z.number().int().positive(),
  moveNumber: z.number().int().positive(),
  playerColor: PlayerColorSchema,
  phase: GamePhaseSchema,
  movedPiece: z.enum(['p', 'n', 'b', 'r', 'q', 'k']),
  moveNature: MoveNatureSchema,
  scoreContext: ScoreContextSchema,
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
  pvGapWin: z.number().nonnegative().nullable(),
  clockRemainingSec: z.number().nonnegative().nullable(),
  timeSpentSec: z.number().nonnegative().nullable(),
  boardStateDiff: BoardStateDiffSchema,
  objectiveFacts: z.array(z.string()).min(1).max(6),
  secondaryTacticalTag: z.string().nullable(),
});
export type CriticalMomentTelemetry = z.infer<typeof CriticalMomentTelemetrySchema>;

export const MicroTelemetrySummarySchema = z.object({
  gamesAnalyzedByStockfish: z.number().int().positive(),
  totalPlayerMoves: z.number().int().nonnegative(),
  avgWinLossPerMove: z.number().nonnegative(),
  winLossByPhase: z.object({
    opening: z.object({ moves: z.number().int().nonnegative(), avgWinLoss: z.number().nonnegative(), blunders: z.number().int().nonnegative() }),
    middlegame: z.object({ moves: z.number().int().nonnegative(), avgWinLoss: z.number().nonnegative(), blunders: z.number().int().nonnegative() }),
    endgame: z.object({ moves: z.number().int().nonnegative(), avgWinLoss: z.number().nonnegative(), blunders: z.number().int().nonnegative() }),
  }),
  winLossByPiece: z.record(
    z.string(),
    z.object({ moves: z.number().int().nonnegative(), totalWinLoss: z.number().nonnegative(), avgWinLoss: z.number().nonnegative() }),
  ),
  winLossByScoreContext: z.object({
    winning: z.object({ moves: z.number().int().nonnegative(), totalWinLoss: z.number().nonnegative() }),
    balanced: z.object({ moves: z.number().int().nonnegative(), totalWinLoss: z.number().nonnegative() }),
    defending: z.object({ moves: z.number().int().nonnegative(), totalWinLoss: z.number().nonnegative() }),
  }),
  tacticalVsStrategic: z.object({
    tacticalErrorsCount: z.number().int().nonnegative(),
    strategicErrorsCount: z.number().int().nonnegative(),
    tacticalWinLoss: z.number().nonnegative(),
    strategicWinLoss: z.number().nonnegative(),
  }),
  slowErosionGamesCount: z.number().int().nonnegative(),
  conversionStats: z.object({
    winningPositionsReached: z.number().int().nonnegative(),
    winningPositionsConverted: z.number().int().nonnegative(),
    winningPositionsBlown: z.number().int().nonnegative(),
    conversionRatePct: z.number().min(0).max(100),
  }),
  clockStats: z.object({
    zeitnotBlunders: z.number().int().nonnegative(),
    zeitnotMoves: z.number().int().nonnegative(),
    impulsiveBlunders: z.number().int().nonnegative(),
  }),
  secondaryTacticalAnnotations: z.record(z.string(), z.number().int().nonnegative()),
});
export type MicroTelemetrySummary = z.infer<typeof MicroTelemetrySummarySchema>;

export const TrackMatchSummarySchema = z.object({
  trackId: z.string(),
  matchedCount: z.number().int().nonnegative(),
  relaxed: z.boolean(),
  analyzedCount: z.number().int().nonnegative(),
});
export type TrackMatchSummary = z.infer<typeof TrackMatchSummarySchema>;

export const CoachV2RequestPayloadSchema = z.object({
  macroIndex: NeutralMacroIndexSchema,
  investigationPlan: InvestigationPlanSchema,
  trackMatchSummaries: z.array(TrackMatchSummarySchema),
  microTelemetrySummary: MicroTelemetrySummarySchema,
  criticalMoments: z.array(CriticalMomentTelemetrySchema).max(30),
});
export type CoachV2RequestPayload = z.infer<typeof CoachV2RequestPayloadSchema>;
