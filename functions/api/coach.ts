import {
  COACH_REPORT_JSON_SCHEMA,
  CoachReportSchema,
  CoachV2RequestPayloadSchema,
  type CoachReport,
  type CoachV2RequestPayload,
} from '../../src/contracts';
import {
  DEFAULT_LLM_MODEL,
  callGeminiStructured,
  checkIpRateLimit,
  jsonResponse,
  verifyOptionalTurnstile,
  type BaseAiEnv,
} from './_rateLimit';

const MAX_BODY_BYTES = 153_600; // 150 KB

const COACH_SYSTEM_PROMPT = `Tu es un entraîneur d'échecs titré FIDE (Grand Maître / Maître International) réalisant l'ÉTAPE 2 d'une enquête libre multi-parties.
Langue de réponse : FRANÇAIS exclusivement.
Ton style : direct, exigeant, chirurgical, concret, orienté progrès Elo réel. Zéro flatterie, zéro formule creuse.

LIBERTÉ TOTALE DE DIAGNOSTIC :
Tu n'es limité à aucune liste prédéfinie de motifs. Croise :
1. \`macroIndex\` : l'index statistique neutre complet de toute la période (répertoire par couleur/1er coup/ECO, positions récurrentes, types de finales, roques, durées, psychologie/tilt, évolution chronologique).
2. \`investigationPlan\` & \`trackMatchSummaries\` : les pistes d'enquête choisies à l'Étape 1. Dis explicitement pour chaque piste si Stockfish la CONFIRME, la NUANCE ou la RÉFUTE.
3. \`microTelemetrySummary\` & \`criticalMoments\` : les preuves géométriques et positionnelles objectives extraites après Stockfish MultiPV 3 (\`boardStateDiff\` et \`objectiveFacts\`).

RÈGLE D'OR ANTI-HALLUCINATION (NON NÉGOCIABLE) :
1. Interdiction absolue d'inventer des chiffres, des coups, des variantes, des cases ou des ouvertures absents du JSON reçu.
2. Chaque exemple concret cité DOIT référencer uniquement un \`exampleId\` exact figurant dans \`criticalMoments\` (ex. "EX-01"). L'interface hydrate automatiquement les échiquiers interactifs correspondants.
3. Ne prétends jamais une tendance statistique si l'effectif indiqué n'est pas significatif (\`statisticallyMeaningful: false\`), et cite toujours le nombre réel de parties.
4. Dans \`next20GamesActionPlan\`, donne 3 à 5 règles opérationnelles strictes et vérifiables dès les 20 prochaines parties.`;

function sanitizeReportExampleIds(
  report: CoachReport,
  payload: CoachV2RequestPayload,
): CoachReport {
  const validIds = new Set(payload.criticalMoments.map((m) => m.exampleId));
  const idsByTrack = new Map<string, string[]>();
  for (const m of payload.criticalMoments) {
    for (const t of m.trackIds) {
      const list = idsByTrack.get(t) ?? [];
      list.push(m.exampleId);
      idsByTrack.set(t, list);
    }
  }
  const fallbackIds = payload.criticalMoments.slice(0, 2).map((m) => m.exampleId);

  return {
    ...report,
    investigationFindings: report.investigationFindings.map((f) => {
      const filtered = f.exampleIds.filter((id) => validIds.has(id));
      const trackIds = idsByTrack.get(f.trackId) ?? [];
      return {
        ...f,
        exampleIds: filtered.length > 0 ? filtered : trackIds.slice(0, 2),
      };
    }),
    discoveredWeaknesses: report.discoveredWeaknesses.map((w) => {
      const filtered = w.exampleIds.filter((id) => validIds.has(id));
      return {
        ...w,
        exampleIds: filtered.length > 0 ? filtered : fallbackIds,
      };
    }),
    repertoireAndTrapsReport: {
      ...report.repertoireAndTrapsReport,
      keyLeaks: report.repertoireAndTrapsReport.keyLeaks.map((leak) => ({
        ...leak,
        exampleIds: leak.exampleIds.filter((id) => validIds.has(id)),
      })),
    },
  };
}

export const onRequestPost: PagesFunction<BaseAiEnv> = async (context) => {
  const rate = await checkIpRateLimit(context.request, 'coach', 15, 3600);
  if (!rate.allowed) {
    return jsonResponse(
      {
        error: 'RATE_LIMITED',
        message: 'Limite horaire atteinte pour /api/coach.',
      },
      429,
      { 'Retry-After': '60' },
    );
  }

  const turnstileOk = await verifyOptionalTurnstile(context.request, context.env);
  if (!turnstileOk) {
    return jsonResponse(
      { error: 'TURNSTILE_FAILED', message: 'Vérification anti-bot refusée.' },
      403,
    );
  }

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
  if (new TextEncoder().encode(rawBody).byteLength > MAX_BODY_BYTES) {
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

  const payloadResult = CoachV2RequestPayloadSchema.safeParse(parsedJson);
  if (!payloadResult.success) {
    return jsonResponse(
      {
        error: 'INVALID_PAYLOAD',
        message: 'Le payload V2 ne respecte pas le contrat Zod.',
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
        message: 'La clé GEMINI_API_KEY n’est pas configurée côté serveur.',
      },
      503,
    );
  }

  const model = context.env.LLM_MODEL?.trim() || DEFAULT_LLM_MODEL;
  const payload = payloadResult.data;

  try {
    const llmRes = await callGeminiStructured({
      apiKey,
      model,
      systemInstruction: COACH_SYSTEM_PROMPT,
      inputText: `Voici l'index neutre complet, les pistes d'enquête et les preuves Stockfish + télémétrie positionnelle. Produis le rapport final JSON :\n${JSON.stringify(payload)}`,
      jsonSchema: COACH_REPORT_JSON_SCHEMA,
      thinkingLevel: 'medium',
      maxOutputTokens: 16384,
    });

    if (!llmRes.ok) {
      return jsonResponse(
        { error: 'LLM_UPSTREAM_ERROR', message: llmRes.message },
        llmRes.status === 429 ? 429 : 502,
      );
    }

    const validatedReport = CoachReportSchema.parse({
      ...(JSON.parse(llmRes.text) as Record<string, unknown>),
      reportSource: 'ai',
    });
    const sanitized = sanitizeReportExampleIds(validatedReport, payload);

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
