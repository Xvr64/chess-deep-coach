import { Chess } from 'chess.js';
import type {
  AnalysisScope,
  FetchGamesRequest,
  GameResult,
  NormalizedGame,
  NormalizedMove,
  PlayerColor,
  TimeClass,
} from '../contracts';
import {
  AdapterNetworkError,
  RateLimitError,
  UserNotFoundError,
  computeTimeSpent,
  extractOpeningFromHeaders,
  extractSequentialPgnClocks,
  fetchWithRetry,
  parseTimeControl,
} from './normalizer';

export interface ChesscomRawPlayer {
  username: string;
  rating?: number;
  result?: string;
}

export interface ChesscomRawGame {
  url: string;
  pgn?: string;
  time_control?: string;
  end_time?: number;
  rated?: boolean;
  time_class?: string;
  rules?: string;
  white: ChesscomRawPlayer;
  black: ChesscomRawPlayer;
}

const NINETY_DAYS_MS = 90 * 24 * 60 * 60 * 1000;

const CHESSCOM_DRAW_RESULTS = new Set([
  'agreed',
  'repetition',
  'stalemate',
  'insufficient',
  '50move',
  'timevsinsufficient',
]);

function mapChesscomResult(resultStr: string | undefined): GameResult {
  if (resultStr === 'win') return 'win';
  if (resultStr && CHESSCOM_DRAW_RESULTS.has(resultStr)) return 'draw';
  return 'loss';
}

function mapChesscomTimeClass(raw: string | undefined): TimeClass | null {
  if (raw === 'bullet' || raw === 'blitz' || raw === 'rapid') return raw;
  if (raw === 'daily') return 'classical';
  return null;
}

function extractChesscomGameId(url: string, endTime?: number): string {
  const match = /\/game\/(?:live|daily)\/(\d+)/.exec(url);
  if (match?.[1]) return match[1];
  const tail = url.split('/').filter(Boolean).pop() ?? 'unknown';
  return `${tail}-${endTime ?? 0}`;
}

export function getChesscomScopeConfig(
  scope: AnalysisScope,
  explicitLimit?: number,
  nowMs = Date.now(),
): {
  cap: number;
  maxArchives: number;
  cutoffMs: number | null;
  politeDelayMs: number;
} {
  if (explicitLimit !== undefined) {
    return {
      cap: explicitLimit,
      maxArchives: 36,
      cutoffMs: scope === 'last_3_months' ? nowMs - NINETY_DAYS_MS : null,
      politeDelayMs: 60,
    };
  }
  switch (scope) {
    case 'last_50':
      return { cap: 50, maxArchives: 24, cutoffMs: null, politeDelayMs: 40 };
    case 'last_100':
      return { cap: 100, maxArchives: 24, cutoffMs: null, politeDelayMs: 40 };
    case 'last_3_months':
      return {
        cap: 1500,
        maxArchives: 4,
        cutoffMs: nowMs - NINETY_DAYS_MS,
        politeDelayMs: 80,
      };
    case 'all_time':
      return { cap: 2000, maxArchives: 36, cutoffMs: null, politeDelayMs: 140 };
  }
}

export function isArchiveWithinThreeMonths(
  yearStr: string,
  monthStr: string,
  nowMs = Date.now(),
): boolean {
  const year = Number(yearStr);
  const month = Number(monthStr);
  if (!Number.isInteger(year) || !Number.isInteger(month)) return false;
  // End of that archive month in UTC
  const archiveEndMs = Date.UTC(year, month, 0, 23, 59, 59);
  return archiveEndMs >= nowMs - NINETY_DAYS_MS;
}

export function parseChesscomGame(
  raw: ChesscomRawGame,
  targetUsername: string,
  expectedTimeClass: TimeClass,
): NormalizedGame | null {
  if (raw.rules !== 'chess') return null;
  const mappedTimeClass = mapChesscomTimeClass(raw.time_class);
  if (mappedTimeClass !== expectedTimeClass) return null;
  if (!raw.pgn) return null;

  const normalizedTarget = targetUsername.trim().toLowerCase();
  let playerColor: PlayerColor;
  if (raw.white.username.toLowerCase() === normalizedTarget) {
    playerColor = 'white';
  } else if (raw.black.username.toLowerCase() === normalizedTarget) {
    playerColor = 'black';
  } else {
    return null;
  }

  const chess = new Chess();
  try {
    chess.loadPgn(raw.pgn);
  } catch {
    return null;
  }

  const verboseMoves = chess.history({ verbose: true });
  if (verboseMoves.length < 10) return null;

  const clocks = extractSequentialPgnClocks(raw.pgn);
  const { initialTimeSec, incrementSec } = parseTimeControl(raw.time_control);
  const headers = chess.header();
  const { eco, openingName } = extractOpeningFromHeaders(headers);

  let prevWhiteClock: number | null = initialTimeSec > 0 ? initialTimeSec : null;
  let prevBlackClock: number | null = initialTimeSec > 0 ? initialTimeSec : null;

  const moves: NormalizedMove[] = [];
  for (let i = 0; i < verboseMoves.length; i++) {
    const m = verboseMoves[i]!;
    const color: PlayerColor = m.color === 'w' ? 'white' : 'black';
    const ply = i + 1;
    const moveNumber = Math.floor(i / 2) + 1;
    const uci = `${m.from}${m.to}${m.promotion ?? ''}`;
    const clockRemainingSec = clocks[i] ?? null;

    let timeSpentSec: number | null = null;
    if (color === 'white') {
      timeSpentSec = computeTimeSpent(prevWhiteClock, clockRemainingSec, incrementSec);
      if (clockRemainingSec !== null) prevWhiteClock = clockRemainingSec;
    } else {
      timeSpentSec = computeTimeSpent(prevBlackClock, clockRemainingSec, incrementSec);
      if (clockRemainingSec !== null) prevBlackClock = clockRemainingSec;
    }

    moves.push({
      ply,
      moveNumber,
      color,
      san: m.san,
      uci,
      fenBefore: m.before,
      fenAfter: m.after,
      clockRemainingSec,
      timeSpentSec,
      precomputedEvalAfter: null,
    });
  }

  const playerSide = playerColor === 'white' ? raw.white : raw.black;
  const oppSide = playerColor === 'white' ? raw.black : raw.white;

  return {
    id: extractChesscomGameId(raw.url, raw.end_time),
    platform: 'chesscom',
    url: raw.url,
    playedAt: raw.end_time
      ? new Date(raw.end_time * 1000).toISOString()
      : new Date().toISOString(),
    timeClass: mappedTimeClass,
    initialTimeSec,
    incrementSec,
    playerColor,
    playerRating: playerSide.rating ?? null,
    opponentRating: oppSide.rating ?? null,
    opponentUsername: oppSide.username,
    result: mapChesscomResult(playerSide.result),
    termination: headers['Termination'] ?? playerSide.result ?? 'unknown',
    eco,
    openingName,
    pgn: raw.pgn,
    moves,
    hasPrecomputedEvals: false,
  };
}

function parseArchiveYearMonth(archiveUrl: string): { year: string; month: string } | null {
  const match = /\/games\/(\d{4})\/(\d{2})$/.exec(archiveUrl);
  if (!match?.[1] || !match[2]) return null;
  return { year: match[1], month: match[2] };
}

function waitMs(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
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

export async function fetchChesscomGames(
  req: Omit<FetchGamesRequest, 'platform'> & { apiBase?: string },
): Promise<NormalizedGame[]> {
  const {
    username,
    timeClass,
    scope = 'last_100',
    limit,
    onProgress,
    shouldStopEarly,
    signal,
    apiBase = '/api/chesscom',
  } = req;
  const cleanUsername = username.trim();
  const nowMs = Date.now();
  const { cap, maxArchives, cutoffMs, politeDelayMs } = getChesscomScopeConfig(
    scope,
    limit,
    nowMs,
  );

  onProgress?.(0, `Récupération des archives Chess.com de ${cleanUsername}...`);
  const archivesRes = await fetchWithRetry(
    `${apiBase}?action=archives&username=${encodeURIComponent(cleanUsername)}`,
    {},
    3,
    signal,
  );

  if (archivesRes.status === 404) {
    throw new UserNotFoundError('Chess.com', cleanUsername);
  }
  if (archivesRes.status === 429) {
    throw new RateLimitError('Chess.com', Number(archivesRes.headers.get('Retry-After') ?? '2'));
  }
  if (!archivesRes.ok) {
    throw new AdapterNetworkError(`Erreur archives Chess.com (${archivesRes.status})`);
  }

  const archivesJson = (await archivesRes.json()) as { archives?: string[] };
  const archiveUrls = Array.isArray(archivesJson.archives)
    ? [...archivesJson.archives].reverse().slice(0, maxArchives)
    : [];

  const collected: NormalizedGame[] = [];

  for (let aIdx = 0; aIdx < archiveUrls.length; aIdx++) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (shouldStopEarly?.()) {
      return collected;
    }

    const archiveUrl = archiveUrls[aIdx]!;
    const ym = parseArchiveYearMonth(archiveUrl);
    if (!ym) continue;

    if (
      scope === 'last_3_months' &&
      !isArchiveWithinThreeMonths(ym.year, ym.month, nowMs)
    ) {
      break;
    }

    if (aIdx > 0 && politeDelayMs > 0) {
      await waitMs(politeDelayMs, signal);
    }

    const monthRes = await fetchWithRetry(
      `${apiBase}?action=month&username=${encodeURIComponent(cleanUsername)}&year=${ym.year}&month=${ym.month}`,
      {},
      3,
      signal,
    );

    if (monthRes.status === 429) {
      if (collected.length >= 20) {
        return collected;
      }
      throw new RateLimitError('Chess.com', Number(monthRes.headers.get('Retry-After') ?? '2'));
    }
    if (!monthRes.ok) {
      continue;
    }

    const monthData = (await monthRes.json()) as { games?: ChesscomRawGame[] };
    const monthGames = Array.isArray(monthData.games)
      ? [...monthData.games].reverse()
      : [];

    let hitOlderThanCutoff = false;
    for (const rawGame of monthGames) {
      if (shouldStopEarly?.()) {
        return collected;
      }
      if (cutoffMs !== null && rawGame.end_time !== undefined) {
        if (rawGame.end_time * 1000 < cutoffMs) {
          hitOlderThanCutoff = true;
          continue;
        }
      }

      const normalized = parseChesscomGame(rawGame, cleanUsername, timeClass);
      if (normalized) {
        collected.push(normalized);
        onProgress?.(
          collected.length,
          scope === 'last_50' || scope === 'last_100'
            ? `${collected.length}/${cap} parties Chess.com récupérées (${ym.month}/${ym.year})...`
            : `${collected.length} parties Chess.com récupérées (${ym.month}/${ym.year})...`,
        );
        if (collected.length >= cap) {
          return collected;
        }
      }
    }

    if (hitOlderThanCutoff && scope === 'last_3_months') {
      break;
    }
  }

  return collected;
}
