import {
  AggregatedReportPayloadSchema,
  COACH_REPORT_JSON_SCHEMA,
  CoachReportSchema,
  type AggregatedReportPayload,
  type CoachReport,
} from '../../src/contracts';

interface Env {
  GEMINI_API_KEY?: string;
  LLM_MODEL?: string;
}

const MAX_BODY_BYTES = 153_600; // 150 KB
const DEFAULT_LLM_MODEL = 'gemini-4-neon';

const SYSTEM_INSTRUCTION = `Tu es un entraîneur d'échecs titré FIDE (Grand Maître / Maître International) spécialisé dans l'analyse statistique multi-parties.
Langue de réponse : FRANÇAIS exclusivement.
Ton style : direct, exigeant, chirurgical, concret, orienté progrès Elo réel. Zéro flatterie, zéro formule creuse du type « continue tes efforts ».

RÈGLE D'OR ANTI-HALLUCINATION (ABSOLUE) :
1. Tu as l'interdiction totale d'inventer des coups, des variantes, des cases, des statistiques, des ouvertures, des scores Elo ou des exemples qui ne figurent pas explicitement dans le JSON fourni.
2. Tu dois référencer les parties et positions concrètes UNIQUEMENT par leur identifiant exact \`exampleId\` (ex: "EX-01", "EX-02") présent dans \`rankedPatterns[].examples\` ou \`openingWeaknesses[].example\`. L'interface hydrate automatiquement les échiquiers interactifs à partir de ces \`exampleId\`.
3. Classe tes axes d'amélioration par impact cumulé réel en Win% (\`totalWinLossImpact\`) tel que mesuré dans le JSON.
4. Dans \`next20GamesActionPlan\`, donne exactement 3 règles opérationnelles concrètes, vérifiables et applicables immédiatement dès les 20 prochaines parties.`;

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

interface InteractionContentPart {
  type?: string;
  text?: string;
}

interface InteractionStep {
  type?: string;
  content?: InteractionContentPart[];
}

interface InteractionResponse {
  id?: string;
  status?: string;
  output_text?: string;
  steps?: InteractionStep[];
  error?: { message?: string };
}

function extractOutputText(interaction: InteractionResponse): string {
  if (typeof interaction.output_text === 'string' && interaction.output_text.trim()) {
    return interaction.output_text;
  }
  const steps = Array.isArray(interaction.steps) ? interaction.steps : [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i];
    if (step?.type === 'model_output' && Array.isArray(step.content)) {
      const texts = step.content
        .filter((c) => c.type === 'text' && typeof c.text === 'string')
        .map((c) => c.text!);
      if (texts.length > 0) {
        return texts.join('');
      }
    }
  }
  return '';
}

function sanitizeExampleIds(
  report: CoachReport,
  payload: AggregatedReportPayload,
): CoachReport {
  const validIds = new Set<string>();
  const idsByPattern = new Map<string, string[]>();

  for (const rp of payload.rankedPatterns) {
    const ids = rp.examples.map((e) => e.exampleId);
    idsByPattern.set(rp.patternId, ids);
    for (const id of ids) validIds.add(id);
  }
  const openingIds: string[] = [];
  for (const ow of payload.openingWeaknesses) {
    validIds.add(ow.example.exampleId);
    openingIds.push(ow.example.exampleId);
  }

  return {
    ...report,
    topImprovementAxes: report.topImprovementAxes.map((axis) => {
      const filtered = axis.exampleIds.filter((id) => validIds.has(id));
      const fallback = idsByPattern.get(axis.patternId) ?? [];
      return {
        ...axis,
        exampleIds: filtered.length > 0 ? filtered : fallback.slice(0, 2),
      };
    }),
    openingTrapReport: {
      ...report.openingTrapReport,
      items: report.openingTrapReport.items.map((item) => {
        const filtered = item.exampleIds.filter((id) => validIds.has(id));
        const matchOw = payload.openingWeaknesses.find(
          (ow) => ow.eco === item.eco || ow.openingName === item.openingName,
        );
        return {
          ...item,
          exampleIds:
            filtered.length > 0
              ? filtered
              : matchOw
                ? [matchOw.example.exampleId]
                : openingIds.slice(0, 1),
        };
      }),
    },
  };
}

export const onRequestPost: PagesFunction<Env> = async (context) => {
  const contentLengthHeader = context.request.headers.get('Content-Length');
  if (contentLengthHeader) {
    const declaredLen = Number(contentLengthHeader);
    if (Number.isFinite(declaredLen) && declaredLen > MAX_BODY_BYTES) {
      return jsonResponse(
        { error: 'PAYLOAD_TOO_LARGE', message: 'Le payload dépasse la limite de 150 KB.' },
        413,
      );
    }
  }

  const rawBody = await context.request.text();
  const actualBytes = new TextEncoder().encode(rawBody).byteLength;
  if (actualBytes > MAX_BODY_BYTES) {
    return jsonResponse(
      { error: 'PAYLOAD_TOO_LARGE', message: 'Le payload dépasse la limite de 150 KB.' },
      413,
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    return jsonResponse(
      { error: 'INVALID_JSON', message: 'Corps JSON invalide.' },
      400,
    );
  }

  const payloadResult = AggregatedReportPayloadSchema.safeParse(parsedJson);
  if (!payloadResult.success) {
    return jsonResponse(
      {
        error: 'INVALID_PAYLOAD',
        message: 'Le payload agrégé ne respecte pas le contrat Zod.',
        issues: payloadResult.error.issues.slice(0, 5),
      },
      400,
    );
  }

  const apiKey = context.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return jsonResponse(
      {
        error: 'GEMINI_API_KEY_MISSING',
        message:
          'La variable secrète GEMINI_API_KEY n’est pas configurée côté Cloudflare Pages. Le rapport déterministe complet reste affiché ci-dessous.',
      },
      503,
    );
  }

  const model = context.env.LLM_MODEL?.trim() || DEFAULT_LLM_MODEL;
  const payload = payloadResult.data;

  try {
    const geminiRes = await fetch(
      'https://generativelanguage.googleapis.com/v1/interactions',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          model,
          store: false,
          system_instruction: SYSTEM_INSTRUCTION,
          input: `Voici les statistiques agrégées et prouvées mathématiquement du joueur. Produis le rapport de coaching JSON strict :\n${JSON.stringify(payload)}`,
          generation_config: {
            thinking_level: 'medium',
            max_output_tokens: 8192,
          },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: COACH_REPORT_JSON_SCHEMA,
          },
        }),
      },
    );

    if (!geminiRes.ok) {
      const errText = await geminiRes.text().catch(() => '');
      return jsonResponse(
        {
          error: 'LLM_UPSTREAM_ERROR',
          message: `Erreur Gemini API (${geminiRes.status}) : ${errText.slice(0, 200)}`,
        },
        502,
      );
    }

    const interaction = (await geminiRes.json()) as InteractionResponse;
    const outputText = extractOutputText(interaction);
    if (!outputText) {
      return jsonResponse(
        {
          error: 'LLM_EMPTY_RESPONSE',
          message: 'Réponse vide du modèle Gemini.',
        },
        502,
      );
    }

    const parsedReportJson = JSON.parse(outputText) as unknown;
    const validatedReport = CoachReportSchema.parse(parsedReportJson);
    const sanitized = sanitizeExampleIds(validatedReport, payload);

    return jsonResponse({ report: sanitized, model }, 200);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erreur inconnue';
    return jsonResponse(
      {
        error: 'COACH_SYNTHESIS_FAILED',
        message: `Échec de la synthèse coach : ${msg}`,
      },
      502,
    );
  }
};
