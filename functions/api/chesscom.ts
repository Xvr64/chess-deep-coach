const USERNAME_RE = /^[a-zA-Z0-9_-]{2,40}$/;
const YEAR_RE = /^\d{4}$/;
const MONTH_RE = /^(0[1-9]|1[0-2])$/;

const CHESSCOM_USER_AGENT =
  'ChessDeepCoach/1.0 (https://chess-deep-coach.pages.dev; contact: heryxx44@gmail.com)';

function jsonResponse(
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

function isCurrentMonth(year: string, month: string): boolean {
  const now = new Date();
  const currentYear = String(now.getUTCFullYear());
  const currentMonth = String(now.getUTCMonth() + 1).padStart(2, '0');
  return year === currentYear && month === currentMonth;
}

export const onRequestGet: PagesFunction = async (context) => {
  const url = new URL(context.request.url);
  const action = url.searchParams.get('action');
  const rawUsername = url.searchParams.get('username')?.trim() ?? '';

  if (!USERNAME_RE.test(rawUsername)) {
    return jsonResponse(
      { error: 'INVALID_USERNAME', message: 'Nom d’utilisateur Chess.com invalide.' },
      400,
    );
  }

  const username = rawUsername.toLowerCase();
  let upstreamUrl: string;
  let cacheControl = 'public, max-age=300';

  if (action === 'archives') {
    upstreamUrl = `https://api.chess.com/pub/player/${encodeURIComponent(username)}/games/archives`;
  } else if (action === 'month') {
    const year = url.searchParams.get('year') ?? '';
    const month = url.searchParams.get('month') ?? '';
    if (!YEAR_RE.test(year) || !MONTH_RE.test(month)) {
      return jsonResponse(
        { error: 'INVALID_DATE', message: 'Paramètres year/month invalides.' },
        400,
      );
    }
    upstreamUrl = `https://api.chess.com/pub/player/${encodeURIComponent(username)}/games/${year}/${month}`;
    cacheControl = isCurrentMonth(year, month)
      ? 'public, max-age=180'
      : 'public, max-age=86400';
  } else {
    return jsonResponse(
      { error: 'INVALID_ACTION', message: 'Action autorisée: archives ou month.' },
      400,
    );
  }

  try {
    const upstreamResponse = await fetch(upstreamUrl, {
      method: 'GET',
      headers: {
        'User-Agent': CHESSCOM_USER_AGENT,
        Accept: 'application/json',
      },
    });

    if (upstreamResponse.status === 404 || upstreamResponse.status === 410) {
      return jsonResponse(
        {
          error: 'USER_NOT_FOUND',
          message: `Compte Chess.com introuvable : ${rawUsername}`,
        },
        404,
      );
    }

    if (upstreamResponse.status === 429) {
      const retryAfter = upstreamResponse.headers.get('Retry-After') ?? '2';
      return jsonResponse(
        {
          error: 'RATE_LIMITED',
          message: 'Limite de requêtes Chess.com atteinte, nouvelle tentative en cours.',
          retryAfter,
        },
        429,
        { 'Retry-After': retryAfter },
      );
    }

    if (!upstreamResponse.ok) {
      return jsonResponse(
        {
          error: 'UPSTREAM_ERROR',
          message: `Erreur API Chess.com (${upstreamResponse.status}).`,
        },
        502,
      );
    }

    const text = await upstreamResponse.text();
    return new Response(text, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': cacheControl,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown relay error';
    return jsonResponse(
      { error: 'RELAY_FAILURE', message: `Échec relais Chess.com: ${message}` },
      502,
    );
  }
};
