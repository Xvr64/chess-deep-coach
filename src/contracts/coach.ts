import { z } from 'zod';

export const WeaknessDomainSchema = z.enum([
  'opening',
  'middlegame_strategy',
  'tactics',
  'endgame',
  'time_psychology',
  'repertoire',
  'other',
]);
export type WeaknessDomain = z.infer<typeof WeaknessDomainSchema>;

export const InvestigationFindingSchema = z.object({
  trackId: z.string().min(1),
  title: z.string().min(3),
  verdict: z.enum(['confirmed', 'nuanced', 'refuted']),
  summary: z.string().min(10),
  exampleIds: z.array(z.string().min(1)),
});
export type InvestigationFinding = z.infer<typeof InvestigationFindingSchema>;

export const DiscoveredWeaknessSchema = z.object({
  title: z.string().min(3),
  domain: WeaknessDomainSchema,
  impactSummary: z.string().min(3),
  deepExplanation: z.string().min(10),
  concreteFix: z.string().min(10),
  exampleIds: z.array(z.string().min(1)),
});
export type DiscoveredWeakness = z.infer<typeof DiscoveredWeaknessSchema>;

export const RepertoireLeakItemSchema = z.object({
  label: z.string().min(3),
  diagnosis: z.string().min(5),
  fix: z.string().min(5),
  exampleIds: z.array(z.string().min(1)),
});

export const CoachReportSchema = z.object({
  headlineVerdict: z.string().min(10),
  playerProfileAndEvolution: z.string().min(10),
  investigationFindings: z.array(InvestigationFindingSchema).min(1),
  discoveredWeaknesses: z.array(DiscoveredWeaknessSchema).min(1).max(6),
  repertoireAndTrapsReport: z.object({
    summary: z.string().min(5),
    keyLeaks: z.array(RepertoireLeakItemSchema),
  }),
  endgameAndConversionReport: z.string().min(10),
  next20GamesActionPlan: z.array(z.string().min(5)).min(3).max(5),
  reportSource: z.enum(['ai', 'deterministic_fallback']).default('ai'),
});
export type CoachReport = z.infer<typeof CoachReportSchema>;

export const COACH_REPORT_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    headlineVerdict: {
      type: 'string',
      description: 'Diagnostic sans détour en 2-3 phrases sur ce qui bloque réellement la progression du joueur.',
    },
    playerProfileAndEvolution: {
      type: 'string',
      description: 'Profil global, points forts, équilibre tactique/stratégique et évolution chronologique sur la période.',
    },
    investigationFindings: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          trackId: { type: 'string' },
          title: { type: 'string' },
          verdict: { type: 'string', enum: ['confirmed', 'nuanced', 'refuted'] },
          summary: { type: 'string' },
          exampleIds: { type: 'array', items: { type: 'string' } },
        },
        required: ['trackId', 'title', 'verdict', 'summary', 'exampleIds'],
      },
    },
    discoveredWeaknesses: {
      type: 'array',
      minItems: 3,
      maxItems: 6,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          title: { type: 'string' },
          domain: {
            type: 'string',
            enum: [
              'opening',
              'middlegame_strategy',
              'tactics',
              'endgame',
              'time_psychology',
              'repertoire',
              'other',
            ],
          },
          impactSummary: { type: 'string' },
          deepExplanation: { type: 'string' },
          concreteFix: { type: 'string' },
          exampleIds: { type: 'array', items: { type: 'string' } },
        },
        required: [
          'title',
          'domain',
          'impactSummary',
          'deepExplanation',
          'concreteFix',
          'exampleIds',
        ],
      },
    },
    repertoireAndTrapsReport: {
      type: 'object',
      additionalProperties: false,
      properties: {
        summary: { type: 'string' },
        keyLeaks: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              label: { type: 'string' },
              diagnosis: { type: 'string' },
              fix: { type: 'string' },
              exampleIds: { type: 'array', items: { type: 'string' } },
            },
            required: ['label', 'diagnosis', 'fix', 'exampleIds'],
          },
        },
      },
      required: ['summary', 'keyLeaks'],
    },
    endgameAndConversionReport: {
      type: 'string',
    },
    next20GamesActionPlan: {
      type: 'array',
      minItems: 3,
      maxItems: 5,
      items: { type: 'string' },
    },
  },
  required: [
    'headlineVerdict',
    'playerProfileAndEvolution',
    'investigationFindings',
    'discoveredWeaknesses',
    'repertoireAndTrapsReport',
    'endgameAndConversionReport',
    'next20GamesActionPlan',
  ],
} as const;
