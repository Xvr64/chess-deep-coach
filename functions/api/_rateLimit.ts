export interface BaseAiEnv {
  GEMINI_API_KEY?: string;
  LLM_MODEL?: string;
  TURNSTILE_SECRET_KEY?: string;
}

export const DEFAULT_LLM_MODEL = 'gemini-4-neon';

export function jsonResponse(
  body: unknown,
  status: number,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  });
}

export function getClientIp(request: Request): string {
  const cfIp = request.headers.get('CF-Connecting-IP');
  if (cfIp) return cfIp.trim();
  const forwarded = request.headers.get('X-Forwarded-For');
  if (forwarded) return forwarded.split(',')[0]?.trim() || 'unknown';
  return 'local-dev';
}

export async function checkIpRateLimit(
  request: Request,
  bucket: string,
  maxRequests = 15,
  windowSec = 3600,
): Promise<{ allowed: boolean; remaining: number }> {
  try {
    const cacheStorage = caches as unknown as { default?: Cache };
    const cache = cacheStorage?.default;
    if (!cache) {
      return { allowed: true, remaining: maxRequests };
    }

    const ip = getClientIp(request);
    // Do not throttle localhost loopback during local dev/E2E runs
    if (ip === '127.0.0.1' || ip === '::1' || ip === 'local-dev') {
      return { allowed: true, remaining: maxRequests };
    }

    const windowSlot = Math.floor(Date.now() / (windowSec * 1000));
    const cacheUrl = `https://rate-limit.internal/${encodeURIComponent(bucket)}/${encodeURIComponent(ip)}/${windowSlot}`;
    const cacheKey = new Request(cacheUrl, { method: 'GET' });

    const existing = await cache.match(cacheKey);
    let count = 0;
    if (existing) {
      const parsed = (await existing.json().catch(() => ({ count: 0 }))) as {
        count?: number;
      };
      count = typeof parsed.count === 'number' ? parsed.count : 0;
    }

    if (count >= maxRequests) {
      return { allowed: false, remaining: 0 };
    }

    const nextCount = count + 1;
    await cache.put(
      cacheKey,
      new Response(JSON.stringify({ count: nextCount }), {
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': `public, max-age=${windowSec}`,
        },
      }),
    );

    return { allowed: true, remaining: Math.max(0, maxRequests - nextCount) };
  } catch {
    return { allowed: true, remaining: maxRequests };
  }
}

export async function verifyOptionalTurnstile(
  request: Request,
  env: BaseAiEnv,
): Promise<boolean> {
  const secret = env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) return true;

  const token = request.headers.get('X-Turnstile-Token')?.trim();
  if (!token) return false;

  try {
    const formData = new FormData();
    formData.append('secret', secret);
    formData.append('response', token);
    const ip = getClientIp(request);
    if (ip && ip !== 'local-dev') {
      formData.append('remoteip', ip);
    }

    const res = await fetch(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      {
        method: 'POST',
        body: formData,
      },
    );
    if (!res.ok) return false;
    const data = (await res.json()) as { success?: boolean };
    return Boolean(data.success);
  } catch {
    return false;
  }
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
  status?: string;
  error?: { message?: string; code?: string } | string;
  output_text?: string;
  steps?: InteractionStep[];
}

function stripJsonCodeFences(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('```')) {
    return trimmed
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '')
      .trim();
  }
  return trimmed;
}

function extractInteractionText(interaction: InteractionResponse): string {
  if (typeof interaction.output_text === 'string' && interaction.output_text.trim()) {
    return stripJsonCodeFences(interaction.output_text);
  }
  const steps = Array.isArray(interaction.steps) ? interaction.steps : [];
  const trailingTexts: string[] = [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const step = steps[i];
    if (step?.type === 'model_output' && Array.isArray(step.content)) {
      const texts = step.content
        .filter((c) => c.type === 'text' && typeof c.text === 'string')
        .map((c) => c.text!);
      if (texts.length > 0) {
        trailingTexts.unshift(texts.join(''));
      }
    } else if (trailingTexts.length > 0) {
      break;
    }
  }
  return stripJsonCodeFences(trailingTexts.join(''));
}

export async function callGeminiStructured(opts: {
  apiKey: string;
  model: string;
  systemInstruction: string;
  inputText: string;
  jsonSchema: unknown;
  thinkingLevel?: 'low' | 'medium' | 'high';
  maxOutputTokens?: number;
}): Promise<{ ok: true; text: string } | { ok: false; status: number; message: string }> {
  const res = await fetch(
    'https://generativelanguage.googleapis.com/v1/interactions',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': opts.apiKey,
      },
      body: JSON.stringify({
        model: opts.model,
        store: false,
        system_instruction: opts.systemInstruction,
        input: opts.inputText,
        generation_config: {
          thinking_level: opts.thinkingLevel ?? 'medium',
          max_output_tokens: opts.maxOutputTokens ?? 8192,
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: opts.jsonSchema,
        },
      }),
    },
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    return {
      ok: false,
      status: res.status,
      message: `Erreur Gemini API (${res.status}) : ${errText.slice(0, 800)}`,
    };
  }

  const interaction = (await res.json()) as InteractionResponse;
  const text = extractInteractionText(interaction);
  if (!text) {
    const errSummary =
      typeof interaction.error === 'string'
        ? interaction.error
        : interaction.error?.message || interaction.error?.code || '';
    const statusInfo = interaction.status ? `status=${interaction.status}` : 'status=unknown';
    return {
      ok: false,
      status: 502,
      message: `Réponse vide du modèle Gemini (${statusInfo}${errSummary ? `, ${errSummary}` : ''}).`,
    };
  }

  return { ok: true, text };
}
