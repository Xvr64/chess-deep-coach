import { z } from 'zod';
import { PatternIdSchema } from './patterns';

export const ImprovementAxisSchema = z.object({
  title: z.string().min(3),
  patternId: PatternIdSchema,
  quantifiedImpact: z.string().min(3),
  mechanicalExplanation: z.string().min(10),
  trainingRoutine: z.string().min(10),
  exampleIds: z.array(z.string().min(1)),
});
export type ImprovementAxis = z.infer<typeof ImprovementAxisSchema>;

export const OpeningTrapItemSchema = z.object({
  eco: z.string(),
  openingName: z.string(),
  diagnosis: z.string().min(5),
  fix: z.string().min(5),
  exampleIds: z.array(z.string().min(1)),
});
export type OpeningTrapItem = z.infer<typeof OpeningTrapItemSchema>;

export const CoachReportSchema = z.object({
  headlineVerdict: z.string().min(10),
  playerProfileSummary: z.string().min(10),
  topImprovementAxes: z.array(ImprovementAxisSchema).min(1).max(5),
  openingTrapReport: z.object({
    summary: z.string().min(5),
    items: z.array(OpeningTrapItemSchema),
  }),
  timeAndMentalReport: z.string().min(10),
  next20GamesActionPlan: z.array(z.string().min(5)).min(3).max(3),
});
export type CoachReport = z.infer<typeof CoachReportSchema>;

export const COACH_REPORT_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    headlineVerdict: {
      type: 'string',
      description: 'Diagnostic direct et exigeant en 2 phrases basé uniquement sur les statistiques fournies.',
    },
    playerProfileSummary: {
      type: 'string',
      description: 'Forces constatées (Blancs vs Noirs, phases) et profil de risque prouvé par les données.',
    },
    topImprovementAxes: {
      type: 'array',
      minItems: 1,
      maxItems: 5,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          title: { type: 'string' },
          patternId: {
            type: 'string',
            enum: [
              'HANGING_PIECE',
              'FORK',
              'PIN_OR_SKEWER',
              'FORCED_MATE',
              'EDGE_PAWN_CAPTURE',
              'OPENING_AND_KING_SAFETY',
              'TIME_MANAGEMENT',
              'ENDGAME_AND_CONVERSION',
            ],
          },
          quantifiedImpact: { type: 'string' },
          mechanicalExplanation: { type: 'string' },
          trainingRoutine: { type: 'string' },
          exampleIds: {
            type: 'array',
            items: { type: 'string' },
          },
        },
        required: [
          'title',
          'patternId',
          'quantifiedImpact',
          'mechanicalExplanation',
          'trainingRoutine',
          'exampleIds',
        ],
      },
    },
    openingTrapReport: {
      type: 'object',
      additionalProperties: false,
      properties: {
        summary: { type: 'string' },
        items: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              eco: { type: 'string' },
              openingName: { type: 'string' },
              diagnosis: { type: 'string' },
              fix: { type: 'string' },
              exampleIds: {
                type: 'array',
                items: { type: 'string' },
              },
            },
            required: ['eco', 'openingName', 'diagnosis', 'fix', 'exampleIds'],
          },
        },
      },
      required: ['summary', 'items'],
    },
    timeAndMentalReport: {
      type: 'string',
      description: 'Analyse de la gestion du temps (zeitnot, impulsivité) et de la conversion des positions gagnantes.',
    },
    next20GamesActionPlan: {
      type: 'array',
      minItems: 3,
      maxItems: 3,
      items: { type: 'string' },
      description: 'Exactement 3 règles opérationnelles strictes à appliquer dès les 20 prochaines parties.',
    },
  },
  required: [
    'headlineVerdict',
    'playerProfileSummary',
    'topImprovementAxes',
    'openingTrapReport',
    'timeAndMentalReport',
    'next20GamesActionPlan',
  ],
} as const;
