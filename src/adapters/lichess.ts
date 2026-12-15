import { Chess } from 'chess.js';
import type {
  AnalysisScope,
  FetchGamesRequest,
  GameResult,
  NormalizedGame,
  NormalizedMove,
  PlayerColor,
  RawEval,
  TimeClass,
} from '../contracts';
import {
  AdapterNetworkError,
  RateLimitError,
  UserNotFoundError,
  computeTimeSpent,
  fetchWithRetry,
} from './normalizer';

export interface LichessAnalysisEntry {
  eval?: number;
  mate?: number;
  best?: string;
  variation?: string;
}

export interface LichessRawGame {
  id: string;
  rated?: boolean;
  variant?: string;
  speed?: string;
  perf?: string;
  createdAt?: number;
  lastMoveAt?: number;
  status?: string;
  winner?: 'white' | 'black';
  moves?: string;
  pgn?: string;
  clocks?: number[];
  analysis?: LichessAnalysisEntry[];
  opening?: {
    eco?: string;
    name?: string;
    ply?: number;
  };
  clock?: {
    initial?: number;
    increment?: number;
    totalTime?: number;
  };
  players?: {
    white?: { user?: { name?: string; id?: string }; rating?: number };
    black?: { user?: { name?: string; id?: string }; rating?: number };
  };
}

const NINETY_DAYS_MS = 90 * 24 * 60 * 60 * 1000;

export function getLichessQueryConfig(
  scope: AnalysisScope,
  explicitLimit?: number,
  nowMs = Date.now(),
): {
  fetchMax: number;
  cap: number;
  sinceMs: number | null;
} {
  if (explicitLimit !== undefined) {
    return {
      fetchMax: Math.min(explicitLimit + 25, 2000),
      cap: explicitLimit,
      sinceMs: scope === 'last_3_months' ? nowMs - NINETY_DAYS_MS : null,
    };
  }
  switch (scope) {
    case 'last_50':
      return { fetchMax: 65, cap: 50, sinceMs: null };
    case 'last_100':
      return { fetchMax: 120, cap: 100, sinceMs: null };
    case 'last_3_months':
      return { fetchMax: 1500, cap: 1500, sinceMs: nowMs - NINETY_DAYS_MS };
    case 'all_time':
      return { fetchMax: 2000, cap: 2000, sinceMs: null };
  }
}

function mapLichessSpeedToTimeClass(speed: string | undefined): TimeClass | null {
  if (speed === 'bullet' || speed === 'blitz' || speed === 'rapid' || speed === 'classical') {
    return speed;
  }
  return null;
}

function mapLichessResult(
  winner: 'white' | 'black' | undefined,
  playerColor: PlayerColor,
): GameResult {
  if (!winner) return 'draw';
  return winner === playerColor ? 'win' : 'loss';
}

function mapLichessAnalysis(entry: LichessAnalysisEntry | undefined): RawEval | null {
  if (!entry) return null;
  if (typeof entry.mate === 'number') {
    return {
      cp: null,
      mate: entry.mate,
      bestUci: entry.best,
      pvUci: entry.variation ? entry.variation.split(/\s+/).filter(Boolean) : undefined,
    };
  }
  if (typeof entry.eval === 'number') {
    return {
      cp: entry.eval,
      mate: null,
      bestUci: entry.best,
      pvUci: entry.variation ? entry.variation.split(/\s+/).filter(Boolean) : undefined,
    };
  }
  return null;
}

export function parseLichessNdjsonGame(
  raw: LichessRawGame,
  targetUsername: string,
  expectedTimeClass: TimeClass,
): NormalizedGame | null {
  if (raw.variant !== 'standard') return null;
  const speed = mapLichessSpeedToTimeClass(raw.speed ?? raw.perf);
  if (speed !== expectedTimeClass) return null;

  const whiteName = raw.players?.white?.user?.name ?? '';
  const blackName = raw.players?.black?.user?.name ?? '';
  const normalizedTarget = targetUsername.trim().toLowerCase();

  let playerColor: PlayerColor;
  if (whiteName.toLowerCase() === normalizedTarget) {
    playerColor = 'white';
  } else if (blackName.toLowerCase() === normalizedTarget) {
    playerColor = 'black';
  } else {
    return null;
  }

  const moveTokens = raw.moves ? raw.moves.trim().split(/\s+/).filter(Boolean) : [];
  const chess = new Chess();

  if (moveTokens.length > 0) {
    for (const san of moveTokens) {
      try {
        const res = chess.move(san);
        if (!res) return null;
      } catch {
        return null;
      }
    }
  } else if (raw.pgn) {
    try {
      chess.loadPgn(raw.pgn);
    } catch {
      return null;
    }
  } else {
    return null;
  }

  const verboseMoves = chess.history({ verbose: true });
  if (verboseMoves.length < 10) return null;

  const initialTimeSec = raw.clock?.initial ?? 0;
  const incrementSec = raw.clock?.increment ?? 0;
  const clocksCs = Array.isArray(raw.clocks) ? raw.clocks : [];
  const analysisArr = Array.isArray(raw.analysis) ? raw.analysis : [];

  const moves: NormalizedMove[] = [];
  let prevWhiteClock: number | null = initialTimeSec > 0 ? initialTimeSec : null;
  let prevBlackClock: number | null = initialTimeSec > 0 ? initialTimeSec : null;
  let evalCount = 0;

  for (let i = 0; i < verboseMoves.length; i++) {
    const m = verboseMoves[i]!;
    const color: PlayerColor = m.color === 'w' ? 'white' : 'black';
    const ply = i + 1;
    const moveNumber = Math.floor(i / 2) + 1;
    const uci = `${m.from}${m.to}${m.promotion ?? ''}`;

    const rawClockCs = clocksCs[i];
    const clockRemainingSec =
      typeof rawClockCs === 'number' && Number.isFinite(rawClockCs)
        ? Math.round((rawClockCs / 100) * 10) / 10
        : null;

    let timeSpentSec: number | null = null;
    if (color === 'white') {
      timeSpentSec = computeTimeSpent(prevWhiteClock, clockRemainingSec, incrementSec);
      if (clockRemainingSec !== null) prevWhiteClock = clockRemainingSec;
    } else {
      timeSpentSec = computeTimeSpent(prevBlackClock, clockRemainingSec, incrementSec);
      if (clockRemainingSec !== null) prevBlackClock = clockRemainingSec;
    }

    const precomputedEvalAfter = mapLichessAnalysis(analysisArr[i]);
    if (precomputedEvalAfter !== null) evalCount++;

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
      precomputedEvalAfter,
    });
  }

  const hasPrecomputedEvals =
    moves.length > 0 && evalCount >= Math.floor(moves.length * 0.8);

  const playerInfo =
    playerColor === 'white' ? raw.players?.white : raw.players?.black;
  const oppInfo =
    playerColor === 'white' ? raw.players?.black : raw.players?.white;

  return {
    id: raw.id,
    platform: 'lichess',
    url: `https://lichess.org/${raw.id}`,
    playedAt: raw.createdAt
      ? new Date(raw.createdAt).toISOString()
      : new Date().toISOString(),
    timeClass: speed,
    initialTimeSec,
    incrementSec,
    playerColor,
    playerRating: playerInfo?.rating ?? null,
    opponentRating: oppInfo?.rating ?? null,
    opponentUsername: oppInfo?.user?.name ?? 'Anonymous',
    result: mapLichessResult(raw.winner, playerColor),
    termination: raw.status ?? 'unknown',
    eco: raw.opening?.eco ?? null,
    openingName: raw.opening?.name ?? null,
    pgn: raw.pgn ?? chess.pgn(),
    moves,
    hasPrecomputedEvals,
  };
}

export async function fetchLichessGames(
  req: Omit<FetchGamesRequest, 'platform'>,
): Promise<NormalizedGame[]> {
  const {
    username,
    timeClass,
    scope = 'last_100',
    limit,
    onProgress,
    shouldStopEarly,
    signal,
  } = req;
  const cleanUsername = username.trim();
  const { fetchMax, cap, sinceMs } = getLichessQueryConfig(scope, limit);

  const params = new URLSearchParams({
    max: String(fetchMax),
    perfType: timeClass,
    evals: 'true',
    clocks: 'true',
    opening: 'true',
    pgnInJson: 'true',
  });
  if (sinceMs !== null) {
    params.set('since', String(Math.floor(sinceMs)));
  }

  const url = `https://lichess.org/api/games/user/${encodeURIComponent(cleanUsername)}?${params.toString()}`;
  onProgress?.(0, `Connexion à Lichess pour ${cleanUsername}...`);

  const response = await fetchWithRetry(
    url,
    {
      headers: {
        Accept: 'application/x-ndjson',
      },
    },
    3,
    signal,
  );

  if (response.status === 404) {
    throw new UserNotFoundError('Lichess', cleanUsername);
  }
  if (response.status === 429) {
    throw new RateLimitError('Lichess', Number(response.headers.get('Retry-After') ?? '2'));
  }
  if (!response.ok) {
    throw new AdapterNetworkError(`Erreur Lichess HTTP ${response.status}`);
  }

  const games: NormalizedGame[] = [];

  if (response.body) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      if (signal?.aborted) {
        await reader.cancel().catch(() => undefined);
        throw new DOMException('Aborted', 'AbortError');
      }
      if (shouldStopEarly?.()) {
        await reader.cancel().catch(() => undefined);
        return games;
      }

      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        if (shouldStopEarly?.()) {
          await reader.cancel().catch(() => undefined);
          return games;
        }
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed = JSON.parse(trimmed) as LichessRawGame;
          const normalized = parseLichessNdjsonGame(parsed, cleanUsername, timeClass);
          if (normalized) {
            games.push(normalized);
            onProgress?.(
              games.length,
              scope === 'last_50' || scope === 'last_100'
                ? `${games.length}/${cap} parties Lichess récupérées...`
                : `${games.length} parties Lichess récupérées...`,
            );
            if (games.length >= cap) {
              await reader.cancel().catch(() => undefined);
              return games;
            }
          }
        } catch {
          // Ignore malformed individual NDJSON lines
        }
      }
    }

    if (buffer.trim() && games.length < cap && !shouldStopEarly?.()) {
      try {
        const parsed = JSON.parse(buffer.trim()) as LichessRawGame;
        const normalized = parseLichessNdjsonGame(parsed, cleanUsername, timeClass);
        if (normalized) {
          games.push(normalized);
        }
      } catch {
        // Ignore trailing malformed line
      }
    }
  } else {
    const text = await response.text();
    for (const line of text.split('\n')) {
      if (shouldStopEarly?.()) return games;
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed) as LichessRawGame;
        const normalized = parseLichessNdjsonGame(parsed, cleanUsername, timeClass);
        if (normalized) {
          games.push(normalized);
          if (games.length >= cap) break;
        }
      } catch {
        // Ignore malformed lines
      }
    }
  }

  return games;
}
