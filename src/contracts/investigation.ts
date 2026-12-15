import { z } from 'zod';
import {
  AnalysisScopeSchema,
  GameResultSchema,
  PlatformSchema,
  PlayerColorSchema,
  TimeClassSchema,
} from './game';

export const CastlingTypeSchema = z.enum([
  'same_side',
  'opposite_side',
  'player_uncastled',
  'opponent_uncastled',
  'both_uncastled',
]);
export type CastlingType = z.infer<typeof CastlingTypeSchema>;

export const EndgameTypeSchema = z.enum([
  'none',
  'pawn_only',
  'rook_endgame',
  'rook_and_minor',
  'queen_endgame',
  'same_color_bishops',
  'opposite_color_bishops',
  'bishop_vs_knight',
  'minor_pieces',
  'heavy_pieces',
]);
export type EndgameType = z.infer<typeof EndgameTypeSchema>;

export const TerminationCategorySchema = z.enum([
  'checkmate',
  'resignation',
  'timeout',
  'abandoned',
  'other',
]);
export type TerminationCategory = z.infer<typeof TerminationCategorySchema>;

export const ScoreStatSchema = z.object({
  games: z.number().int().nonnegative(),
  wins: z.number().int().nonnegative(),
  draws: z.number().int().nonnegative(),
  losses: z.number().int().nonnegative(),
  scorePct: z.number().min(0).max(100),
  avgMoves: z.number().nonnegative(),
  quickLossRatePct: z.number().min(0).max(100),
  statisticallyMeaningful: z.boolean(),
});
export type ScoreStat = z.infer<typeof ScoreStatSchema>;

export const SessionContextSchema = z.enum([
  'after_loss',
  'losing_streak',
  'late_session',
  'fresh',
]);
export type SessionContext = z.infer<typeof SessionContextSchema>;

export const RatingDiffBucketSchema = z.enum(['higher', 'similar', 'lower']);
export type RatingDiffBucket = z.infer<typeof RatingDiffBucketSchema>;

export const IndexedGameRecordSchema = z.object({
  gameId: z.string(),
  url: z.string().url(),
  timestamp: z.number(),
  color: PlayerColorSchema,
  result: GameResultSchema,
  playerRating: z.number().int().nonnegative().nullable(),
  opponentRating: z.number().int().nonnegative().nullable(),
  ratingDiff: z.number().int().nullable(),
  eco: z.string().nullable(),
  openingName: z.string().nullable(),
  firstMovesSan: z.array(z.string()),
  earlyPositionFens: z.array(z.string()),
  totalMoves: z.number().int().nonnegative(),
  termination: TerminationCategorySchema,
  castlingType: CastlingTypeSchema,
  reachedEndgame: z.boolean(),
  endgameType: EndgameTypeSchema,
  finalClockSec: z.number().nonnegative().nullable(),
  pctTimeRemainingAtEnd: z.number().nonnegative().nullable(),
  hadLowTime: z.boolean(),
  sessionIndex: z.number().int().positive(),
  previousGameResult: GameResultSchema.nullable(),
  consecutiveLossesBefore: z.number().int().nonnegative(),
});
export type IndexedGameRecord = z.infer<typeof IndexedGameRecordSchema>;

export const RepertoireReplyLineSchema = z.object({
  move: z.string(),
  eco: z.string(),
  openingName: z.string(),
  stats: ScoreStatSchema,
});
export type RepertoireReplyLine = z.infer<typeof RepertoireReplyLineSchema>;

export const WhiteRepertoireGroupSchema = z.object({
  firstMove: z.string(),
  stats: ScoreStatSchema,
  replies: z.array(RepertoireReplyLineSchema),
});

export const BlackRepertoireGroupSchema = z.object({
  opponentFirstMove: z.string(),
  stats: ScoreStatSchema,
  responses: z.array(RepertoireReplyLineSchema),
});

export const RecurringEarlyPositionSchema = z.object({
  fen: z.string(),
  sampleMoveOrder: z.string(),
  stats: ScoreStatSchema,
});
export type RecurringEarlyPosition = z.infer<typeof RecurringEarlyPositionSchema>;

export const NeutralMacroIndexSchema = z.object({
  playerMeta: z.object({
    username: z.string().min(1),
    platform: PlatformSchema,
    timeClass: TimeClassSchema,
    scope: AnalysisScopeSchema,
    totalGamesIndexed: z.number().int().positive(),
    dateRangeStart: z.string(),
    dateRangeEnd: z.string(),
    averageRating: z.number().int().nonnegative().nullable(),
    overall: ScoreStatSchema,
    white: ScoreStatSchema,
    black: ScoreStatSchema,
  }),
  chronologicalEvolution: z.array(
    z.object({
      label: z.string(),
      games: z.number().int().nonnegative(),
      scorePct: z.number().min(0).max(100),
      avgRating: z.number().int().nonnegative().nullable(),
    }),
  ),
  repertoire: z.object({
    white: z.array(WhiteRepertoireGroupSchema),
    black: z.array(BlackRepertoireGroupSchema),
    recurringEarlyPositions: z.array(RecurringEarlyPositionSchema),
  }),
  endgameMatrix: z.array(
    z.object({
      endgameType: EndgameTypeSchema,
      labelFr: z.string(),
      stats: ScoreStatSchema,
    }),
  ),
  gameStructure: z.object({
    durationBuckets: z.array(
      z.object({
        bucket: z.enum(['<=20', '21-35', '36-50', '51+']),
        stats: ScoreStatSchema,
      }),
    ),
    castlingStats: z.array(
      z.object({
        castlingType: CastlingTypeSchema,
        labelFr: z.string(),
        stats: ScoreStatSchema,
      }),
    ),
    lossTerminations: z.array(
      z.object({
        termination: TerminationCategorySchema,
        count: z.number().int().nonnegative(),
        pctOfLosses: z.number().min(0).max(100),
      }),
    ),
  }),
  psychologyAndContext: z.object({
    afterWin: ScoreStatSchema,
    afterLoss: ScoreStatSchema,
    afterLosingStreak2Plus: ScoreStatSchema,
    sessionEarly1To3: ScoreStatSchema,
    sessionLate4Plus: ScoreStatSchema,
    vsHigherRated: ScoreStatSchema,
    vsSimilarRated: ScoreStatSchema,
    vsLowerRated: ScoreStatSchema,
    lowTimeGames: ScoreStatSchema,
    normalTimeGames: ScoreStatSchema,
  }),
});
export type NeutralMacroIndex = z.infer<typeof NeutralMacroIndexSchema>;

export const InvestigationQuerySchema = z.object({
  color: PlayerColorSchema.optional(),
  results: z.array(GameResultSchema).optional(),
  firstMovesPrefix: z.array(z.string()).optional(),
  ecoPrefixes: z.array(z.string()).optional(),
  openingNameContains: z.string().optional(),
  earlyPositionFen: z.string().optional(),
  minMoves: z.number().int().nonnegative().optional(),
  maxMoves: z.number().int().nonnegative().optional(),
  terminations: z.array(TerminationCategorySchema).optional(),
  endgameTypes: z.array(EndgameTypeSchema).optional(),
  castlingTypes: z.array(CastlingTypeSchema).optional(),
  ratingDiffBucket: RatingDiffBucketSchema.optional(),
  sessionContext: SessionContextSchema.optional(),
  hadLowTime: z.boolean().optional(),
  sortBy: z.enum(['newest', 'shortest', 'longest', 'biggest_upset']),
  limit: z.number().int().min(5).max(15),
});
export type InvestigationQuery = z.infer<typeof InvestigationQuerySchema>;

export const InvestigationTrackSchema = z.object({
  trackId: z.string().min(1),
  title: z.string().min(3),
  hypothesis: z.string().min(5),
  evidenceFromIndex: z.string().min(5),
  query: InvestigationQuerySchema,
});
export type InvestigationTrack = z.infer<typeof InvestigationTrackSchema>;

export const InvestigationPlanSchema = z.object({
  initialObservations: z.array(z.string().min(5)).min(2).max(4),
  tracks: z.array(InvestigationTrackSchema).min(2).max(5),
  planSource: z.enum(['ai', 'deterministic_fallback']).default('ai'),
});
export type InvestigationPlan = z.infer<typeof InvestigationPlanSchema>;

export const InvestigateRequestSchema = z.object({
  macroIndex: NeutralMacroIndexSchema,
  scope: AnalysisScopeSchema,
  maxTargetGames: z.number().int().min(20).max(100),
});
export type InvestigateRequest = z.infer<typeof InvestigateRequestSchema>;

export const INVESTIGATION_PLAN_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    initialObservations: {
      type: 'array',
      minItems: 2,
      maxItems: 4,
      items: { type: 'string' },
      description: '2 à 4 constats factuels immédiats tirés du NeutralMacroIndex.',
    },
    tracks: {
      type: 'array',
      minItems: 3,
      maxItems: 5,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          trackId: { type: 'string' },
          title: { type: 'string' },
          hypothesis: { type: 'string' },
          evidenceFromIndex: { type: 'string' },
          query: {
            type: 'object',
            additionalProperties: false,
            properties: {
              color: { type: 'string', enum: ['white', 'black'] },
              results: {
                type: 'array',
                items: { type: 'string', enum: ['win', 'draw', 'loss'] },
              },
              firstMovesPrefix: { type: 'array', items: { type: 'string' } },
              ecoPrefixes: { type: 'array', items: { type: 'string' } },
              openingNameContains: { type: 'string' },
              earlyPositionFen: { type: 'string' },
              minMoves: { type: 'integer' },
              maxMoves: { type: 'integer' },
              terminations: {
                type: 'array',
                items: {
                  type: 'string',
                  enum: ['checkmate', 'resignation', 'timeout', 'abandoned', 'other'],
                },
              },
              endgameTypes: {
                type: 'array',
                items: {
                  type: 'string',
                  enum: [
                    'none',
                    'pawn_only',
                    'rook_endgame',
                    'rook_and_minor',
                    'queen_endgame',
                    'same_color_bishops',
                    'opposite_color_bishops',
                    'bishop_vs_knight',
                    'minor_pieces',
                    'heavy_pieces',
                  ],
                },
              },
              castlingTypes: {
                type: 'array',
                items: {
                  type: 'string',
                  enum: [
                    'same_side',
                    'opposite_side',
                    'player_uncastled',
                    'opponent_uncastled',
                    'both_uncastled',
                  ],
                },
              },
              ratingDiffBucket: {
                type: 'string',
                enum: ['higher', 'similar', 'lower'],
              },
              sessionContext: {
                type: 'string',
                enum: ['after_loss', 'losing_streak', 'late_session', 'fresh'],
              },
              hadLowTime: { type: 'boolean' },
              sortBy: {
                type: 'string',
                enum: ['newest', 'shortest', 'longest', 'biggest_upset'],
              },
              limit: { type: 'integer', minimum: 5, maximum: 15 },
            },
            required: ['sortBy', 'limit'],
          },
        },
        required: ['trackId', 'title', 'hypothesis', 'evidenceFromIndex', 'query'],
      },
    },
  },
  required: ['initialObservations', 'tracks'],
} as const;
