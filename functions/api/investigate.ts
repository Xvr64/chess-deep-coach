import {
  INVESTIGATION_PLAN_JSON_SCHEMA,
  InvestigateRequestSchema,
  InvestigationPlanSchema,
} from '../../src/contracts';
import {
  DEFAULT_LLM_MODEL,
  callGeminiStructured,
  checkIpRateLimit,
  jsonResponse,
  verifyOptionalTurnstile,
  type BaseAiEnv,
} from './_rateLimit';

const MAX_BODY_BYTES = 102_400; // 100 KB

const INVESTIGATOR_SYSTEM_PROMPT = `Tu es un Grand Maître et analyste de données échiquéennes chargé de l'ÉTAPE 1 d'une enquête ouverte.
Langue : FRANÇAIS exclusivement.

MISSION :
On te fournit un index factuel neutre (\`NeutralMacroIndex\`) couvrant 100% des parties d'un joueur sur la période choisie.
Tu n'as AUCUNE liste fermée de défauts préjugés. Repère LIBREMENT ce qui semble anormal, coûteux ou récurrent dans les données :
- Une ouverture ou un 1er coup spécifique qui sous-performe (ex. Noirs vs 1.d4, Blancs sur telle variante ECO, ou une position FEN récurrente).
- Un type de finale précis où le joueur s'effondre (finales de Tours, fous de même couleur, etc.).
- Une structure de partie coûteuse (roques opposés, roi laissé au centre, défaites rapides <= 20 coups).
- Un phénomène psychologique / chronologique (tilt après défaite, sessions longues 4+ parties, baisse sur le dernier mois, problèmes de pendule).

RÈGLES STRICTES :
1. Produis 3 à 5 pistes d'enquête (\`tracks\`) complémentaires et concrètes, avec des requêtes \`query\` exécutables sur l'historique pour envoyer les parties exactes à Stockfish.
2. N'invente aucun chiffre : appuie chaque \`evidenceFromIndex\` sur les chiffres exacts du JSON reçu, en tenant compte du champ \`statisticallyMeaningful\`.
3. Pour \`earlyPositionFen\`, ne l'utilise que si tu recopies exactement un \`fen\` présent dans \`repertoire.recurringEarlyPositions\`.`;

export const onRequestPost: PagesFunction<BaseAiEnv> = async (context) => {
  const rate = await checkIpRateLimit(context.request, 'investigate', 15, 3600);
  if (!rate.allowed) {
    return jsonResponse(
      {
        error: 'RATE_LIMITED',
        message: 'Limite horaire atteinte pour /api/investigate.',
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

  const declaredLen = Number(context.request.headers.get('Content-Length') ?? '0');
  if (Number.isFinite(declaredLen) && declaredLen > MAX_BODY_BYTES) {
    return jsonResponse(
      { error: 'PAYLOAD_TOO_LARGE', message: 'Le payload dépasse 100 KB.' },
      413,
    );
  }

  const rawBody = await context.request.text();
  if (new TextEncoder().encode(rawBody).byteLength > MAX_BODY_BYTES) {
    return jsonResponse(
      { error: 'PAYLOAD_TOO_LARGE', message: 'Le payload dépasse 100 KB.' },
      413,
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    return jsonResponse({ error: 'INVALID_JSON', message: 'JSON invalide.' }, 400);
  }

  const reqValidation = InvestigateRequestSchema.safeParse(parsedJson);
  if (!reqValidation.success) {
    return jsonResponse(
      {
        error: 'INVALID_PAYLOAD',
        message: 'Payload d’investigation invalide.',
        issues: reqValidation.error.issues.slice(0, 5),
      },
      400,
    );
  }

  const apiKey = context.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return jsonResponse(
      {
        error: 'GEMINI_API_KEY_MISSING',
        message: 'Clé GEMINI_API_KEY non configurée côté serveur.',
      },
      503,
    );
  }

  const model = context.env.LLM_MODEL?.trim() || DEFAULT_LLM_MODEL;

  try {
    const llmRes = await callGeminiStructured({
      apiKey,
      model,
      systemInstruction: INVESTIGATOR_SYSTEM_PROMPT,
      inputText: `Voici le NeutralMacroIndex du joueur (portée : ${reqValidation.data.scope}, budget moteur : ${reqValidation.data.maxTargetGames} parties ciblées max). Choisis 3 à 5 pistes d'enquête :\n${JSON.stringify(reqValidation.data.macroIndex)}`,
      jsonSchema: INVESTIGATION_PLAN_JSON_SCHEMA,
      thinkingLevel: 'medium',
      maxOutputTokens: 8192,
    });

    if (!llmRes.ok) {
      return jsonResponse(
        { error: 'LLM_UPSTREAM_ERROR', message: llmRes.message },
        llmRes.status === 429 ? 429 : 502,
      );
    }

    const parsedPlan = InvestigationPlanSchema.parse({
      ...(JSON.parse(llmRes.text) as Record<string, unknown>),
      planSource: 'ai',
    });

    return jsonResponse({ plan: parsedPlan, model }, 200);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erreur inconnue';
    return jsonResponse(
      { error: 'INVESTIGATION_FAILED', message: `Échec enquête IA : ${msg}` },
      502,
    );
  }
};
