import {
  AggregatedReportPayloadSchema,
  type AggregatedReportPayload,
  type AnalyzedGame,
  type CoachingExample,
  type ColorRecord,
  type GamePhase,
  type KeyMoment,
  type OpeningWeakness,
  type PatternHit,
  type PatternId,
  type PhaseBucket,
  type Platform,
  type RankedPattern,
  type TimeClass,
} from '../contracts';
import { classifyGameMoments, type MomentHitBundle } from './classifier';
import { getZeitnotThresholdSec } from './detectors/timeTrouble';
import { detectPhase } from './phases';

export const PATTERN_LABELS_FR: Record<PatternId, string> = {
  HANGING_PIECE: 'Pièces en prise & captures gratuites manquées',
  FORK: 'Fourchettes tactiques (ratées ou concédées)',
  PIN_OR_SKEWER: 'Clouages & enfilades',
  FORCED_MATE: 'Mats forcés manqués ou concédés',
  EDGE_PAWN_CAPTURE: 'Prises de pion vers le bord (au lieu du centre)',
  OPENING_AND_KING_SAFETY: 'Erreurs d’ouverture & sécurité du roi (roque retardé)',
  TIME_MANAGEMENT: 'Erreurs de pendule (zeitnot & gaffes impulsives)',
  ENDGAME_AND_CONVERSION: 'Technique de finale & conversion d’avantages',
};

function createEmptyPhaseBucket(): PhaseBucket {
  return {
    movesCount: 0,
    avgWinLoss: 0,
    inaccuracies: 0,
    mistakes: 0,
    blunders: 0,
    totalWinLoss: 0,
  };
}

function createPhaseSet(): Record<GamePhase, PhaseBucket> {
  return {
    opening: createEmptyPhaseBucket(),
    middlegame: createEmptyPhaseBucket(),
    endgame: createEmptyPhaseBucket(),
  };
}

function finalizePhaseSet(
  set: Record<GamePhase, PhaseBucket>,
): Record<GamePhase, PhaseBucket> {
  for (const phase of ['opening', 'middlegame', 'endgame'] as const) {
    const b = set[phase];
    b.totalWinLoss = Math.round(b.totalWinLoss * 100) / 100;
    b.avgWinLoss =
      b.movesCount > 0 ? Math.round((b.totalWinLoss / b.movesCount) * 100) / 100 : 0;
  }
  return set;
}

function createEmptyColorRecord(): {
  games: number;
  wins: number;
  draws: number;
  losses: number;
  totalWinLoss: number;
  totalMoves: number;
} {
  return {
    games: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    totalWinLoss: 0,
    totalMoves: 0,
  };
}

function finalizeColorRecord(acc: ReturnType<typeof createEmptyColorRecord>): ColorRecord {
  return {
    games: acc.games,
    wins: acc.wins,
    draws: acc.draws,
    losses: acc.losses,
    avgWinLossPerMove:
      acc.totalMoves > 0
        ? Math.round((acc.totalWinLoss / acc.totalMoves) * 100) / 100
        : 0,
  };
}

function createExampleFromMoment(
  exampleId: string,
  game: AnalyzedGame,
  moment: KeyMoment,
  detectorNote: string,
): CoachingExample {
  return {
    exampleId,
    gameId: game.id,
    gameUrl: game.url,
    ply: moment.ply,
    moveNumber: moment.moveNumber,
    playerColor: game.playerColor,
    fenBefore: moment.fenBefore,
    fenAfter: moment.fenAfter,
    playedUci: moment.playedUci,
    playedSan: moment.playedSan,
    bestUci: moment.bestUci,
    bestSan: moment.bestSan,
    bestPvSan: moment.bestLines[0]?.pvSan ?? [moment.bestSan],
    refutationPvSan: moment.refutationLines[0]?.pvSan ?? [],
    evalBefore: moment.evalBefore,
    evalAfter: moment.evalAfter,
    winLoss: moment.winLoss,
    clockRemainingSec: moment.clockRemainingSec,
    detectorNote,
  };
}

function createFallbackMomentFromMove(
  game: AnalyzedGame,
  ply: number,
): KeyMoment | null {
  const move = game.analyzedMoves.find((m) => m.ply === ply);
  if (!move) return null;
  const bestUci = move.evalBefore.bestUci ?? move.uci;
  return {
    gameId: game.id,
    ply: move.ply,
    moveNumber: move.moveNumber,
    playerColor: game.playerColor,
    fenBefore: move.fenBefore,
    fenAfter: move.fenAfter,
    playedUci: move.uci,
    playedSan: move.san,
    bestUci,
    bestSan: bestUci,
    evalBefore: move.evalBefore,
    evalAfter: move.evalAfter,
    playerWinBefore: move.playerWinBefore,
    playerWinAfter: move.playerWinAfter,
    winLoss: move.winLoss,
    severity: move.severity,
    bestLines: [
      {
        multipv: 1,
        depth: move.evalBefore.depth ?? 11,
        cp: move.evalBefore.cp,
        mate: move.evalBefore.mate,
        pvUci: move.evalBefore.pvUci ?? [bestUci],
        pvSan: [bestUci],
      },
    ],
    refutationLines: [],
    bestSecondGapWin: null,
    clockRemainingSec: move.clockRemainingSec,
    timeSpentSec: move.timeSpentSec,
  };
}

export interface AggregatedAnalyticsOutput {
  payload: AggregatedReportPayload;
  examplesById: Record<string, CoachingExample>;
  allHits: PatternHit[];
}

export function aggregateReport(
  games: AnalyzedGame[],
  meta: { username: string; platform: Platform; timeClass: TimeClass },
): AggregatedAnalyticsOutput {
  if (games.length === 0) {
    throw new Error('Cannot aggregate report on 0 analyzed games');
  }

  const whiteAcc = createEmptyColorRecord();
  const blackAcc = createEmptyColorRecord();
  const overallPhases = createPhaseSet();
  const whitePhases = createPhaseSet();
  const blackPhases = createPhaseSet();

  let ratingSum = 0;
  let ratingCount = 0;

  let gamesWithClocks = 0;
  let zeitnotMoves = 0;
  let zeitnotBlunders = 0;
  let normalTimeMoves = 0;
  let normalTimeBlunders = 0;
  let impulsiveBlunders = 0;

  let winningPositionsReached = 0;
  let winningPositionsConverted = 0;
  let winningPositionsBlown = 0;

  const gameById = new Map<string, AnalyzedGame>();
  const allBundles: MomentHitBundle[] = [];

  for (const game of games) {
    gameById.set(game.id, game);

    if (typeof game.playerRating === 'number') {
      ratingSum += game.playerRating;
      ratingCount++;
    }

    const colorAcc = game.playerColor === 'white' ? whiteAcc : blackAcc;
    const colorPhases = game.playerColor === 'white' ? whitePhases : blackPhases;
    colorAcc.games++;
    if (game.result === 'win') colorAcc.wins++;
    else if (game.result === 'draw') colorAcc.draws++;
    else colorAcc.losses++;

    if (game.peakPlayerWinChance >= 88) {
      winningPositionsReached++;
      if (game.result === 'win') winningPositionsConverted++;
      else winningPositionsBlown++;
    }

    const playerMoves = game.analyzedMoves.filter(
      (m) => m.color === game.playerColor,
    );
    const hasClocks = playerMoves.some((m) => m.clockRemainingSec !== null);
    if (hasClocks && game.initialTimeSec > 0) {
      gamesWithClocks++;
    }
    const zeitnotThreshold = getZeitnotThresholdSec(
      game.timeClass,
      game.initialTimeSec,
    );

    for (const m of playerMoves) {
      colorAcc.totalMoves++;
      colorAcc.totalWinLoss += m.winLoss;

      const phase = detectPhase(m.fenBefore, m.moveNumber);
      for (const bucket of [overallPhases[phase], colorPhases[phase]]) {
        bucket.movesCount++;
        bucket.totalWinLoss += m.winLoss;
        if (m.severity === 'inaccuracy') bucket.inaccuracies++;
        else if (m.severity === 'mistake') bucket.mistakes++;
        else if (m.severity === 'blunder') bucket.blunders++;
      }

      if (m.clockRemainingSec !== null && game.initialTimeSec > 0) {
        if (m.clockRemainingSec < zeitnotThreshold) {
          zeitnotMoves++;
          if (m.winLoss >= 15) zeitnotBlunders++;
        } else {
          normalTimeMoves++;
          if (m.winLoss >= 15) normalTimeBlunders++;
        }
      }
    }

    const bundles = classifyGameMoments(game);
    for (const b of bundles) {
      if (b.hit.subtype === 'IMPULSIVE_BLUNDER') {
        impulsiveBlunders++;
      }
      allBundles.push(b);
    }
  }

  // Deterministic exampleId registry keyed by `${gameId}:${ply}`
  const exampleIdByMomentKey = new Map<string, string>();
  const examplesById: Record<string, CoachingExample> = {};
  let nextExampleSeq = 1;

  function ensureExample(
    game: AnalyzedGame,
    moment: KeyMoment,
    detectorNote: string,
  ): CoachingExample {
    const key = `${game.id}:${moment.ply}`;
    const existingId = exampleIdByMomentKey.get(key);
    if (existingId && examplesById[existingId]) {
      return examplesById[existingId]!;
    }
    const exampleId = `EX-${String(nextExampleSeq++).padStart(2, '0')}`;
    exampleIdByMomentKey.set(key, exampleId);
    const example = createExampleFromMoment(exampleId, game, moment, detectorNote);
    examplesById[exampleId] = example;
    return example;
  }

  // Group hits by PatternId
  const bundlesByPattern = new Map<PatternId, MomentHitBundle[]>();
  for (const b of allBundles) {
    const arr = bundlesByPattern.get(b.hit.patternId) ?? [];
    arr.push(b);
    bundlesByPattern.set(b.hit.patternId, arr);
  }

  const rankedPatterns: RankedPattern[] = [];

  for (const [patternId, patternBundles] of bundlesByPattern.entries()) {
    const gamesSet = new Set<string>();
    const subtypes: Record<string, number> = {};
    let totalWinLossImpact = 0;

    for (const b of patternBundles) {
      gamesSet.add(b.hit.gameId);
      totalWinLossImpact += b.hit.winLoss;
      subtypes[b.hit.subtype] = (subtypes[b.hit.subtype] ?? 0) + 1;
    }

    // Pick top 3 highest-impact examples, prioritizing distinct games
    const sorted = [...patternBundles].sort((a, b) => b.hit.winLoss - a.hit.winLoss);
    const selected: MomentHitBundle[] = [];
    const seenGames = new Set<string>();

    for (const b of sorted) {
      if (selected.length >= 3) break;
      if (!seenGames.has(b.hit.gameId)) {
        seenGames.add(b.hit.gameId);
        selected.push(b);
      }
    }
    for (const b of sorted) {
      if (selected.length >= 3) break;
      if (!selected.includes(b)) {
        selected.push(b);
      }
    }

    const examples: CoachingExample[] = [];
    for (const b of selected) {
      const game = gameById.get(b.hit.gameId);
      if (!game) continue;
      const moment = b.moment ?? createFallbackMomentFromMove(game, b.hit.ply);
      if (!moment) continue;
      examples.push(ensureExample(game, moment, b.hit.detectorNote));
    }

    if (examples.length === 0) continue;

    rankedPatterns.push({
      patternId,
      labelFr: PATTERN_LABELS_FR[patternId],
      occurrences: patternBundles.length,
      gamesAffected: gamesSet.size,
      frequencyPerGame: Math.round((patternBundles.length / games.length) * 100) / 100,
      totalWinLossImpact: Math.round(totalWinLossImpact * 100) / 100,
      avgWinLossPerHit:
        Math.round((totalWinLossImpact / patternBundles.length) * 100) / 100,
      subtypes,
      examples,
    });
  }

  // Sort strictly by cumulative Win% loss impact (real Elo impact)
  rankedPatterns.sort((a, b) => b.totalWinLossImpact - a.totalWinLossImpact);

  // Build openingWeaknesses (top 5 by cumulative impact)
  const openingBuckets = new Map<
    string,
    {
      eco: string;
      openingName: string;
      fenCounts: Map<string, number>;
      games: Set<string>;
      mistakesCount: number;
      totalWinLoss: number;
      bestBundle: MomentHitBundle;
    }
  >();

  for (const b of allBundles) {
    if (b.hit.patternId !== 'OPENING_AND_KING_SAFETY') continue;
    const eco = b.hit.eco ?? '???';
    const openingName = b.hit.openingName ?? 'Ouverture non répertoriée';
    const groupKey = `${eco}::${openingName}`;
    const existing = openingBuckets.get(groupKey);
    const normFen = b.hit.normalizedFen;

    if (!existing) {
      const fenCounts = new Map<string, number>();
      if (normFen) fenCounts.set(normFen, 1);
      openingBuckets.set(groupKey, {
        eco,
        openingName,
        fenCounts,
        games: new Set([b.hit.gameId]),
        mistakesCount: 1,
        totalWinLoss: b.hit.winLoss,
        bestBundle: b,
      });
    } else {
      existing.games.add(b.hit.gameId);
      existing.mistakesCount++;
      existing.totalWinLoss += b.hit.winLoss;
      if (normFen) {
        existing.fenCounts.set(normFen, (existing.fenCounts.get(normFen) ?? 0) + 1);
      }
      if (b.hit.winLoss > existing.bestBundle.hit.winLoss) {
        existing.bestBundle = b;
      }
    }
  }

  const openingWeaknesses: OpeningWeakness[] = Array.from(openingBuckets.values())
    .sort((a, b) => b.totalWinLoss - a.totalWinLoss)
    .slice(0, 5)
    .map((bucket) => {
      let topFen: string | null = null;
      let topFenCount = 0;
      for (const [fen, cnt] of bucket.fenCounts.entries()) {
        if (cnt > topFenCount) {
          topFenCount = cnt;
          topFen = fen;
        }
      }
      const game = gameById.get(bucket.bestBundle.hit.gameId)!;
      const moment =
        bucket.bestBundle.moment ??
        createFallbackMomentFromMove(game, bucket.bestBundle.hit.ply)!;
      const example = ensureExample(
        game,
        moment,
        bucket.bestBundle.hit.detectorNote,
      );

      return {
        eco: bucket.eco,
        openingName: bucket.openingName,
        normalizedFen: topFen,
        gamesCount: bucket.games.size,
        mistakesCount: bucket.mistakesCount,
        avgWinLoss:
          Math.round((bucket.totalWinLoss / bucket.mistakesCount) * 100) / 100,
        totalWinLossImpact: Math.round(bucket.totalWinLoss * 100) / 100,
        example,
      };
    });

  const payload: AggregatedReportPayload = AggregatedReportPayloadSchema.parse({
    playerMeta: {
      username: meta.username,
      platform: meta.platform,
      timeClass: meta.timeClass,
      gamesAnalyzed: games.length,
      whiteRecord: finalizeColorRecord(whiteAcc),
      blackRecord: finalizeColorRecord(blackAcc),
      averageRating: ratingCount > 0 ? Math.round(ratingSum / ratingCount) : null,
    },
    phaseStats: {
      overall: finalizePhaseSet(overallPhases),
      white: finalizePhaseSet(whitePhases),
      black: finalizePhaseSet(blackPhases),
    },
    timeStats: {
      gamesWithClocks,
      zeitnotMoves,
      zeitnotBlunders,
      zeitnotBlunderRatePct:
        zeitnotMoves > 0
          ? Math.round((zeitnotBlunders / zeitnotMoves) * 10000) / 100
          : 0,
      normalTimeMoves,
      normalTimeBlunders,
      normalTimeBlunderRatePct:
        normalTimeMoves > 0
          ? Math.round((normalTimeBlunders / normalTimeMoves) * 10000) / 100
          : 0,
      impulsiveBlunders,
    },
    conversionStats: {
      winningPositionsReached,
      winningPositionsConverted,
      winningPositionsBlown,
      conversionRatePct:
        winningPositionsReached > 0
          ? Math.round((winningPositionsConverted / winningPositionsReached) * 10000) /
            100
          : 100,
    },
    openingWeaknesses,
    rankedPatterns,
  });

  return {
    payload,
    examplesById,
    allHits: allBundles.map((b) => b.hit),
  };
}
