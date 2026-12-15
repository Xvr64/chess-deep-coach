import {
  NeutralMacroIndexSchema,
  type AnalysisScope,
  type CastlingType,
  type EndgameType,
  type GameResult,
  type IndexedGameRecord,
  type NeutralMacroIndex,
  type NormalizedGame,
  type Platform,
  type ScoreStat,
  type TerminationCategory,
  type TimeClass,
} from '../contracts';
import { normalizePositionFen } from './boardUtils';

const SESSION_GAP_MS = 20 * 60 * 1000;

const ENDGAME_LABELS_FR: Record<EndgameType, string> = {
  none: 'Sans finale (décidée avant)',
  pawn_only: 'Finales de Pions',
  rook_endgame: 'Finales de Tours',
  rook_and_minor: 'Tours + Pièces mineures',
  queen_endgame: 'Finales de Dames',
  same_color_bishops: 'Fous de même couleur',
  opposite_color_bishops: 'Fous de couleurs opposées',
  bishop_vs_knight: 'Fou contre Cavalier',
  minor_pieces: 'Finales de Pièces mineures',
  heavy_pieces: 'Finales de Pièces lourdes',
};

const CASTLING_LABELS_FR: Record<CastlingType, string> = {
  same_side: 'Roques du même côté',
  opposite_side: 'Roques opposés',
  player_uncastled: 'Joueur sans roque (adversaire roqué)',
  opponent_uncastled: 'Adversaire sans roque',
  both_uncastled: 'Aucun camp n’a roqué',
};

interface FenPieceComposition {
  wQ: number;
  wR: number;
  wB: number;
  wN: number;
  wP: number;
  bQ: number;
  bR: number;
  bB: number;
  bN: number;
  bP: number;
  wBishopSquares: number[];
  bBishopSquares: number[];
  wNonPawnMat: number;
  bNonPawnMat: number;
}

function inspectFenComposition(fen: string): FenPieceComposition {
  const placement = fen.split(' ')[0] ?? '';
  let rankIdx = 7; // FEN starts at rank 8
  let fileIdx = 0;

  let wQ = 0, wR = 0, wB = 0, wN = 0, wP = 0;
  let bQ = 0, bR = 0, bB = 0, bN = 0, bP = 0;
  const wBishopSquares: number[] = [];
  const bBishopSquares: number[] = [];

  for (let i = 0; i < placement.length; i++) {
    const ch = placement[i]!;
    if (ch === '/') {
      rankIdx--;
      fileIdx = 0;
      continue;
    }
    if (ch >= '1' && ch <= '8') {
      fileIdx += Number(ch);
      continue;
    }
    const sqColor = (rankIdx + fileIdx) % 2; // 0 = dark, 1 = light
    switch (ch) {
      case 'Q': wQ++; break;
      case 'R': wR++; break;
      case 'B': wB++; wBishopSquares.push(sqColor); break;
      case 'N': wN++; break;
      case 'P': wP++; break;
      case 'q': bQ++; break;
      case 'r': bR++; break;
      case 'b': bB++; bBishopSquares.push(sqColor); break;
      case 'n': bN++; break;
      case 'p': bP++; break;
    }
    fileIdx++;
  }

  return {
    wQ, wR, wB, wN, wP,
    bQ, bR, bB, bN, bP,
    wBishopSquares,
    bBishopSquares,
    wNonPawnMat: wQ * 9 + wR * 5 + (wB + wN) * 3,
    bNonPawnMat: bQ * 9 + bR * 5 + (bB + bN) * 3,
  };
}

export function classifyEndgameTypeFromFen(fen: string): EndgameType {
  const c = inspectFenComposition(fen);
  const isEndgame =
    (c.wNonPawnMat <= 13 && c.bNonPawnMat <= 13) ||
    (c.wQ === 0 && c.bQ === 0 && c.wNonPawnMat <= 16 && c.bNonPawnMat <= 16);

  if (!isEndgame) return 'none';

  const totalRooks = c.wR + c.bR;
  const totalQueens = c.wQ + c.bQ;
  const totalMinors = c.wB + c.wN + c.bB + c.bN;

  if (totalQueens === 0 && totalRooks === 0 && totalMinors === 0) {
    return 'pawn_only';
  }
  if (totalQueens === 0 && totalMinors === 0 && totalRooks > 0) {
    return 'rook_endgame';
  }
  if (totalQueens === 0 && totalRooks > 0 && totalMinors > 0) {
    return 'rook_and_minor';
  }
  if (totalRooks === 0 && totalMinors === 0 && totalQueens > 0) {
    return 'queen_endgame';
  }
  if (totalQueens === 0 && totalRooks === 0) {
    if (c.wB === 1 && c.bB === 1 && c.wN === 0 && c.bN === 0) {
      return c.wBishopSquares[0] === c.bBishopSquares[0]
        ? 'same_color_bishops'
        : 'opposite_color_bishops';
    }
    if (
      (c.wB === 1 && c.wN === 0 && c.bN === 1 && c.bB === 0) ||
      (c.bB === 1 && c.bN === 0 && c.wN === 1 && c.wB === 0)
    ) {
      return 'bishop_vs_knight';
    }
    return 'minor_pieces';
  }
  return 'heavy_pieces';
}

export function normalizeTermination(raw: string): TerminationCategory {
  const t = raw.toLowerCase();
  if (t.includes('mate')) return 'checkmate';
  if (t.includes('resign')) return 'resignation';
  if (t.includes('time') || t.includes('flag')) return 'timeout';
  if (t.includes('abandon')) return 'abandoned';
  return 'other';
}

function detectCastlingType(game: NormalizedGame): CastlingType {
  let playerSide: 'K' | 'Q' | null = null;
  let oppSide: 'K' | 'Q' | null = null;

  for (const m of game.moves) {
    if (m.san !== 'O-O' && m.san !== 'O-O-O' && m.san !== 'O-O+' && m.san !== 'O-O-O+' && m.san !== 'O-O#' && m.san !== 'O-O-O#') {
      continue;
    }
    const side: 'K' | 'Q' = m.san.startsWith('O-O-O') ? 'Q' : 'K';
    if (m.color === game.playerColor) {
      if (!playerSide) playerSide = side;
    } else {
      if (!oppSide) oppSide = side;
    }
  }

  if (playerSide && oppSide) {
    return playerSide === oppSide ? 'same_side' : 'opposite_side';
  }
  if (!playerSide && oppSide) return 'player_uncastled';
  if (playerSide && !oppSide) return 'opponent_uncastled';
  return 'both_uncastled';
}

function computeScoreStat(
  records: IndexedGameRecord[],
  minMeaningful = 8,
): ScoreStat {
  const games = records.length;
  if (games === 0) {
    return {
      games: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      scorePct: 0,
      avgMoves: 0,
      quickLossRatePct: 0,
      statisticallyMeaningful: false,
    };
  }
  let wins = 0;
  let draws = 0;
  let losses = 0;
  let movesSum = 0;
  let quickLosses = 0;

  for (const r of records) {
    if (r.result === 'win') wins++;
    else if (r.result === 'draw') draws++;
    else {
      losses++;
      if (r.totalMoves <= 20) quickLosses++;
    }
    movesSum += r.totalMoves;
  }

  const points = wins + draws * 0.5;
  return {
    games,
    wins,
    draws,
    losses,
    scorePct: Math.round((points / games) * 1000) / 10,
    avgMoves: Math.round((movesSum / games) * 10) / 10,
    quickLossRatePct: Math.round((quickLosses / games) * 1000) / 10,
    statisticallyMeaningful: games >= minMeaningful,
  };
}

function buildChronologicalEvolution(
  sortedAsc: IndexedGameRecord[],
  scope: AnalysisScope,
): Array<{ label: string; games: number; scorePct: number; avgRating: number | null }> {
  if (sortedAsc.length === 0) return [];

  if (scope === 'last_3_months' || scope === 'all_time') {
    const byMonth = new Map<string, IndexedGameRecord[]>();
    for (const r of sortedAsc) {
      const d = new Date(r.timestamp);
      const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      const list = byMonth.get(key) ?? [];
      list.push(r);
      byMonth.set(key, list);
    }
    return Array.from(byMonth.entries())
      .slice(-12)
      .map(([label, list]) => {
        const stats = computeScoreStat(list, 6);
        const rated = list.filter((g) => g.playerRating !== null);
        const avgRating =
          rated.length > 0
            ? Math.round(
                rated.reduce((s, g) => s + (g.playerRating ?? 0), 0) / rated.length,
              )
            : null;
        return {
          label,
          games: stats.games,
          scorePct: stats.scorePct,
          avgRating,
        };
      });
  }

  // Split into 3 chronological thirds for last_50 / last_100
  const chunkSize = Math.max(1, Math.ceil(sortedAsc.length / 3));
  const labels = ['Tiers 1 (ancien)', 'Tiers 2 (médian)', 'Tiers 3 (récent)'];
  const result = [];
  for (let i = 0; i < 3; i++) {
    const slice = sortedAsc.slice(i * chunkSize, (i + 1) * chunkSize);
    if (slice.length === 0) continue;
    const stats = computeScoreStat(slice, 6);
    const rated = slice.filter((g) => g.playerRating !== null);
    const avgRating =
      rated.length > 0
        ? Math.round(
            rated.reduce((s, g) => s + (g.playerRating ?? 0), 0) / rated.length,
          )
        : null;
    result.push({
      label: labels[i] ?? `Tranche ${i + 1}`,
      games: stats.games,
      scorePct: stats.scorePct,
      avgRating,
    });
  }
  return result;
}

export interface NeutralIndexOutput {
  records: IndexedGameRecord[];
  macroIndex: NeutralMacroIndex;
}

export function indexGamesNeutrally(
  games: NormalizedGame[],
  meta: {
    username: string;
    platform: Platform;
    timeClass: TimeClass;
    scope: AnalysisScope;
  },
): NeutralIndexOutput {
  if (games.length === 0) {
    throw new Error('Cannot index 0 games');
  }

  // Sort chronologically ascending so session & streak metrics are accurate
  const gamesAsc = [...games].sort(
    (a, b) => Date.parse(a.playedAt) - Date.parse(b.playedAt),
  );

  const recordsAsc: IndexedGameRecord[] = [];
  let prevTimestamp = 0;
  let sessionIndex = 0;
  let previousGameResult: GameResult | null = null;
  let consecutiveLossesBefore = 0;

  for (let idx = 0; idx < gamesAsc.length; idx++) {
    const game = gamesAsc[idx]!;
    const ts = Date.parse(game.playedAt) || idx * 1000;

    if (idx === 0 || ts - prevTimestamp > SESSION_GAP_MS) {
      sessionIndex = 1;
      previousGameResult = null;
      consecutiveLossesBefore = 0;
    } else {
      sessionIndex++;
    }

    const totalMoves =
      game.moves.length > 0 ? game.moves[game.moves.length - 1]!.moveNumber : 0;
    const firstMovesSan = game.moves.slice(0, 10).map((m) => m.san);

    const earlyFensSet = new Set<string>();
    const earlyPositionFens: string[] = [];
    for (const m of game.moves) {
      if (m.moveNumber >= 4 && m.moveNumber <= 11) {
        const nf = normalizePositionFen(m.fenAfter);
        if (!earlyFensSet.has(nf)) {
          earlyFensSet.add(nf);
          earlyPositionFens.push(nf);
        }
      }
    }

    let endgameType: EndgameType = 'none';
    for (const m of game.moves) {
      const eg = classifyEndgameTypeFromFen(m.fenAfter);
      if (eg !== 'none') {
        endgameType = eg;
        break;
      }
    }

    const playerMoves = game.moves.filter((m) => m.color === game.playerColor);
    const lastPlayerClock = [...playerMoves]
      .reverse()
      .find((m) => m.clockRemainingSec !== null)?.clockRemainingSec ?? null;
    const pctTimeRemainingAtEnd =
      lastPlayerClock !== null && game.initialTimeSec > 0
        ? Math.round((lastPlayerClock / game.initialTimeSec) * 1000) / 10
        : null;
    const hadLowTime = playerMoves.some(
      (m) =>
        m.clockRemainingSec !== null &&
        game.initialTimeSec > 0 &&
        m.clockRemainingSec < Math.max(20, game.initialTimeSec * 0.15),
    );

    const ratingDiff =
      game.playerRating !== null && game.opponentRating !== null
        ? game.playerRating - game.opponentRating
        : null;

    recordsAsc.push({
      gameId: game.id,
      url: game.url,
      timestamp: ts,
      color: game.playerColor,
      result: game.result,
      playerRating: game.playerRating,
      opponentRating: game.opponentRating,
      ratingDiff,
      eco: game.eco,
      openingName: game.openingName,
      firstMovesSan,
      earlyPositionFens,
      totalMoves,
      termination: normalizeTermination(game.termination),
      castlingType: detectCastlingType(game),
      reachedEndgame: endgameType !== 'none',
      endgameType,
      finalClockSec: lastPlayerClock,
      pctTimeRemainingAtEnd,
      hadLowTime,
      sessionIndex,
      previousGameResult,
      consecutiveLossesBefore,
    });

    prevTimestamp = ts;
    previousGameResult = game.result;
    consecutiveLossesBefore =
      game.result === 'loss' ? consecutiveLossesBefore + 1 : 0;
  }

  // Return records newest-first to align with standard display/query order
  const records = [...recordsAsc].reverse();

  const whiteRecords = records.filter((r) => r.color === 'white');
  const blackRecords = records.filter((r) => r.color === 'black');
  const ratedRecords = records.filter((r) => r.playerRating !== null);
  const averageRating =
    ratedRecords.length > 0
      ? Math.round(
          ratedRecords.reduce((s, r) => s + (r.playerRating ?? 0), 0) /
            ratedRecords.length,
        )
      : null;

  // Build White repertoire grouped by 1st move
  const whiteByFirst = new Map<string, IndexedGameRecord[]>();
  for (const r of whiteRecords) {
    const first = r.firstMovesSan[0] ?? '?';
    const arr = whiteByFirst.get(first) ?? [];
    arr.push(r);
    whiteByFirst.set(first, arr);
  }
  const whiteRepertoire = Array.from(whiteByFirst.entries())
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 6)
    .map(([firstMove, list]) => {
      const byReply = new Map<string, IndexedGameRecord[]>();
      for (const r of list) {
        const reply = r.firstMovesSan[1] ?? '?';
        const eco = r.eco ?? '???';
        const name = r.openingName ?? 'Ligne standard';
        const k = `${reply}::${eco}::${name}`;
        const arr = byReply.get(k) ?? [];
        arr.push(r);
        byReply.set(k, arr);
      }
      const replies = Array.from(byReply.entries())
        .sort((a, b) => b[1].length - a[1].length)
        .slice(0, 8)
        .map(([k, subList]) => {
          const [move = '?', eco = '???', openingName = ''] = k.split('::');
          return {
            move,
            eco,
            openingName,
            stats: computeScoreStat(subList, 8),
          };
        });
      return {
        firstMove,
        stats: computeScoreStat(list, 8),
        replies,
      };
    });

  // Build Black repertoire grouped by opponent's 1st move (vs 1.e4, vs 1.d4, etc.)
  const blackByOppFirst = new Map<string, IndexedGameRecord[]>();
  for (const r of blackRecords) {
    const oppFirst = r.firstMovesSan[0] ?? '?';
    const arr = blackByOppFirst.get(oppFirst) ?? [];
    arr.push(r);
    blackByOppFirst.set(oppFirst, arr);
  }
  const blackRepertoire = Array.from(blackByOppFirst.entries())
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 6)
    .map(([opponentFirstMove, list]) => {
      const byResponse = new Map<string, IndexedGameRecord[]>();
      for (const r of list) {
        const reply = r.firstMovesSan[1] ?? '?';
        const eco = r.eco ?? '???';
        const name = r.openingName ?? 'Ligne standard';
        const k = `${reply}::${eco}::${name}`;
        const arr = byResponse.get(k) ?? [];
        arr.push(r);
        byResponse.set(k, arr);
      }
      const responses = Array.from(byResponse.entries())
        .sort((a, b) => b[1].length - a[1].length)
        .slice(0, 8)
        .map(([k, subList]) => {
          const [move = '?', eco = '???', openingName = ''] = k.split('::');
          return {
            move,
            eco,
            openingName,
            stats: computeScoreStat(subList, 8),
          };
        });
      return {
        opponentFirstMove,
        stats: computeScoreStat(list, 8),
        responses,
      };
    });

  // Recurring early FEN positions (>= 3 games), sorted by games desc then lowest scorePct
  const byEarlyFen = new Map<
    string,
    { records: IndexedGameRecord[]; sampleMoveOrder: string }
  >();
  for (const r of records) {
    for (const fen of r.earlyPositionFens) {
      const existing = byEarlyFen.get(fen);
      if (!existing) {
        byEarlyFen.set(fen, {
          records: [r],
          sampleMoveOrder: r.firstMovesSan.slice(0, 8).join(' '),
        });
      } else {
        existing.records.push(r);
      }
    }
  }
  const recurringEarlyPositions = Array.from(byEarlyFen.entries())
    .filter(([, v]) => v.records.length >= 3)
    .map(([fen, v]) => ({
      fen,
      sampleMoveOrder: v.sampleMoveOrder,
      stats: computeScoreStat(v.records, 8),
    }))
    .sort(
      (a, b) =>
        a.stats.scorePct - b.stats.scorePct || b.stats.games - a.stats.games,
    )
    .slice(0, 12);

  // Endgame matrix (statistical significance threshold = 6 for endgames)
  const endgameTypes: EndgameType[] = [
    'pawn_only',
    'rook_endgame',
    'rook_and_minor',
    'queen_endgame',
    'same_color_bishops',
    'opposite_color_bishops',
    'bishop_vs_knight',
    'minor_pieces',
    'heavy_pieces',
    'none',
  ];
  const endgameMatrix = endgameTypes
    .map((endgameType) => ({
      endgameType,
      labelFr: ENDGAME_LABELS_FR[endgameType],
      stats: computeScoreStat(
        records.filter((r) => r.endgameType === endgameType),
        6,
      ),
    }))
    .filter((entry) => entry.stats.games > 0);

  // Duration buckets
  const durationBuckets = (
    [
      { bucket: '<=20', pred: (m: number) => m <= 20 },
      { bucket: '21-35', pred: (m: number) => m >= 21 && m <= 35 },
      { bucket: '36-50', pred: (m: number) => m >= 36 && m <= 50 },
      { bucket: '51+', pred: (m: number) => m >= 51 },
    ] as const
  ).map(({ bucket, pred }) => ({
    bucket,
    stats: computeScoreStat(
      records.filter((r) => pred(r.totalMoves)),
      8,
    ),
  }));

  // Castling stats
  const castlingTypes: CastlingType[] = [
    'same_side',
    'opposite_side',
    'player_uncastled',
    'opponent_uncastled',
    'both_uncastled',
  ];
  const castlingStats = castlingTypes
    .map((castlingType) => ({
      castlingType,
      labelFr: CASTLING_LABELS_FR[castlingType],
      stats: computeScoreStat(
        records.filter((r) => r.castlingType === castlingType),
        8,
      ),
    }))
    .filter((c) => c.stats.games > 0);

  // Loss terminations
  const lossRecords = records.filter((r) => r.result === 'loss');
  const termCounts = new Map<TerminationCategory, number>();
  for (const lr of lossRecords) {
    termCounts.set(lr.termination, (termCounts.get(lr.termination) ?? 0) + 1);
  }
  const lossTerminations = Array.from(termCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([termination, count]) => ({
      termination,
      count,
      pctOfLosses:
        lossRecords.length > 0
          ? Math.round((count / lossRecords.length) * 1000) / 10
          : 0,
    }));

  const dateRangeStart = new Date(recordsAsc[0]!.timestamp).toISOString().slice(0, 10);
  const dateRangeEnd = new Date(recordsAsc[recordsAsc.length - 1]!.timestamp)
    .toISOString()
    .slice(0, 10);

  const macroIndex: NeutralMacroIndex = NeutralMacroIndexSchema.parse({
    playerMeta: {
      username: meta.username,
      platform: meta.platform,
      timeClass: meta.timeClass,
      scope: meta.scope,
      totalGamesIndexed: records.length,
      dateRangeStart,
      dateRangeEnd,
      averageRating,
      overall: computeScoreStat(records, 8),
      white: computeScoreStat(whiteRecords, 8),
      black: computeScoreStat(blackRecords, 8),
    },
    chronologicalEvolution: buildChronologicalEvolution(recordsAsc, meta.scope),
    repertoire: {
      white: whiteRepertoire,
      black: blackRepertoire,
      recurringEarlyPositions,
    },
    endgameMatrix,
    gameStructure: {
      durationBuckets,
      castlingStats,
      lossTerminations,
    },
    psychologyAndContext: {
      afterWin: computeScoreStat(
        records.filter((r) => r.previousGameResult === 'win'),
        8,
      ),
      afterLoss: computeScoreStat(
        records.filter((r) => r.previousGameResult === 'loss'),
        8,
      ),
      afterLosingStreak2Plus: computeScoreStat(
        records.filter((r) => r.consecutiveLossesBefore >= 2),
        6,
      ),
      sessionEarly1To3: computeScoreStat(
        records.filter((r) => r.sessionIndex <= 3),
        8,
      ),
      sessionLate4Plus: computeScoreStat(
        records.filter((r) => r.sessionIndex >= 4),
        8,
      ),
      vsHigherRated: computeScoreStat(
        records.filter((r) => r.ratingDiff !== null && r.ratingDiff <= -50),
        8,
      ),
      vsSimilarRated: computeScoreStat(
        records.filter(
          (r) =>
            r.ratingDiff !== null && r.ratingDiff > -50 && r.ratingDiff < 50,
        ),
        8,
      ),
      vsLowerRated: computeScoreStat(
        records.filter((r) => r.ratingDiff !== null && r.ratingDiff >= 50),
        8,
      ),
      lowTimeGames: computeScoreStat(
        records.filter((r) => r.hadLowTime),
        8,
      ),
      normalTimeGames: computeScoreStat(
        records.filter((r) => !r.hadLowTime),
        8,
      ),
    },
  });

  return { records, macroIndex };
}
