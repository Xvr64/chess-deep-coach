import type { NormalizedGame, TimeClass } from '../contracts';

export class UserNotFoundError extends Error {
  constructor(platform: string, username: string) {
    super(`Joueur introuvable sur ${platform} : "${username}".`);
    this.name = 'UserNotFoundError';
  }
}

export class RateLimitError extends Error {
  retryAfterSec: number;
  constructor(platform: string, retryAfterSec = 2) {
    super(`Limite de requêtes atteinte sur ${platform}.`);
    this.name = 'RateLimitError';
    this.retryAfterSec = retryAfterSec;
  }
}

export class AdapterNetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AdapterNetworkError';
  }
}

/**
 * Parses a PGN clock comment such as "[%clk 0:09:58.4]" or "[%clk 3:00]" into seconds.
 */
export function parseClockTag(comment: string): number | null {
  const match = /\[%clk\s+(\d+):(\d{1,2})(?::(\d{1,2}(?:\.\d+)?))?\]/.exec(comment);
  if (!match) return null;

  if (match[3] !== undefined) {
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    const seconds = Number(match[3]);
    if (!Number.isFinite(hours) || !Number.isFinite(minutes) || !Number.isFinite(seconds)) {
      return null;
    }
    return Math.round((hours * 3600 + minutes * 60 + seconds) * 10) / 10;
  }

  const minutes = Number(match[1]);
  const seconds = Number(match[2]);
  if (!Number.isFinite(minutes) || !Number.isFinite(seconds)) {
    return null;
  }
  return Math.round((minutes * 60 + seconds) * 10) / 10;
}

/**
 * Strips PGN header lines, nested variations (...), NAGs ($1), and returns sequential
 * clock values aligned 1-to-1 with each half-move (ply) in the mainline.
 */
export function extractSequentialPgnClocks(pgn: string): Array<number | null> {
  // Remove header lines like [Event "..."]
  const body = pgn
    .replace(/^\[[^\r\n]*\]\s*$/gm, ' ')
    .replace(/;[^\r\n]*/g, ' ');

  const clocks: Array<number | null> = [];
  let i = 0;
  let variationDepth = 0;
  let expectingCommentForLastMove = false;

  while (i < body.length) {
    const ch = body[i]!;

    if (ch === '(') {
      variationDepth++;
      i++;
      continue;
    }
    if (ch === ')') {
      if (variationDepth > 0) variationDepth--;
      i++;
      continue;
    }

    if (ch === '{') {
      const endBrace = body.indexOf('}', i + 1);
      const comment = endBrace === -1 ? body.slice(i + 1) : body.slice(i + 1, endBrace);
      if (variationDepth === 0 && expectingCommentForLastMove && clocks.length > 0) {
        const parsed = parseClockTag(comment);
        if (parsed !== null) {
          clocks[clocks.length - 1] = parsed;
        }
      }
      i = endBrace === -1 ? body.length : endBrace + 1;
      continue;
    }

    if (variationDepth > 0) {
      i++;
      continue;
    }

    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Read next token
    let end = i;
    while (end < body.length && !/[\s{}()]/.test(body[end]!)) {
      end++;
    }
    const token = body.slice(i, end);
    i = end;

    // Skip move numbers like "1.", "12...", "..."
    if (/^\d+\.+$/.test(token) || /^\.+$/.test(token)) {
      continue;
    }
    // Skip NAGs like "$1", "$14"
    if (/^\$\d+$/.test(token)) {
      continue;
    }
    // Stop on game termination markers
    if (token === '1-0' || token === '0-1' || token === '1/2-1/2' || token === '*') {
      break;
    }

    // Mainline SAN token
    clocks.push(null);
    expectingCommentForLastMove = true;
  }

  return clocks;
}

export function parseTimeControl(tc: string | undefined): {
  initialTimeSec: number;
  incrementSec: number;
} {
  if (!tc || tc === '-') {
    return { initialTimeSec: 0, incrementSec: 0 };
  }
  const parts = tc.split('+');
  const baseStr = parts[0] ?? '0';
  const incStr = parts[1] ?? '0';
  if (baseStr.includes('/')) {
    return { initialTimeSec: 0, incrementSec: 0 };
  }
  const initialTimeSec = Number(baseStr);
  const incrementSec = Number(incStr);
  return {
    initialTimeSec: Number.isFinite(initialTimeSec) && initialTimeSec >= 0 ? initialTimeSec : 0,
    incrementSec: Number.isFinite(incrementSec) && incrementSec >= 0 ? incrementSec : 0,
  };
}

export function extractOpeningFromHeaders(
  headers: Record<string, string | null | undefined>,
): {
  eco: string | null;
  openingName: string | null;
} {
  const eco = headers['ECO'] && headers['ECO'] !== '?' ? headers['ECO'] : null;
  const directOpening = headers['Opening'];
  if (directOpening && directOpening !== '?') {
    return { eco, openingName: directOpening };
  }

  const ecoUrl = headers['ECOUrl'];
  if (ecoUrl) {
    const slug = ecoUrl.split('/openings/')[1] ?? '';
    if (slug) {
      const cleaned = slug
        .split('?')[0]!
        .replace(/[-_]+/g, ' ')
        .replace(/\b\d+\s+(?=[a-zA-Z])/g, '')
        .trim();
      if (cleaned) {
        return { eco, openingName: cleaned };
      }
    }
  }

  return { eco, openingName: null };
}

export function computeTimeSpent(
  prevOwnClock: number | null,
  currentOwnClock: number | null,
  incrementSec: number,
): number | null {
  if (prevOwnClock === null || currentOwnClock === null) {
    return null;
  }
  const spent = prevOwnClock + incrementSec - currentOwnClock;
  return Math.max(0, Math.round(spent * 10) / 10);
}

export function filterValidGames(
  games: NormalizedGame[],
  timeClass: TimeClass,
  limit: number,
): NormalizedGame[] {
  return games
    .filter((g) => g.timeClass === timeClass && g.moves.length >= 10)
    .slice(0, limit);
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function fetchWithRetry(
  url: string,
  init: RequestInit = {},
  retries = 3,
  signal?: AbortSignal,
): Promise<Response> {
  let attempt = 0;
  while (true) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const response = await fetch(url, { ...init, signal });
    if (response.status === 429 || (response.status >= 500 && response.status < 600)) {
      if (attempt >= retries) {
        return response;
      }
      const retryHeader = response.headers.get('Retry-After');
      const retrySec = retryHeader ? Number(retryHeader) : NaN;
      const delayMs =
        Number.isFinite(retrySec) && retrySec > 0
          ? Math.min(retrySec * 1000, 10000)
          : Math.min(1000 * Math.pow(2, attempt), 8000);
      attempt++;
      await sleep(delayMs, signal);
      continue;
    }
    return response;
  }
}
