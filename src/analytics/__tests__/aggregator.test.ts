import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import {
  AggregatedReportPayloadSchema,
  ENGINE_VERSION,
  type AnalyzedGame,
  type AnalyzedMove,
  type KeyMoment,
} from '../../contracts';
import { aggregateReport } from '../aggregator';
import { parseUciMove } from '../boardUtils';
import { detectBlownWinningPosition } from '../detectors/endgameConversion';

function makeAnalyzedGameWithMoments(opts: {
  id: string;
  result: 'win' | 'loss' | 'draw';
  peakPlayerWinChance: number;
  eco: string;
  openingName: string;
  moments: Array<{
    fenBefore: string;
    playedUci: string;
    bestPvUci: string[];
    refutationPvUci: string[];
    moveNumber: number;
    winLoss: number;
    playerWinBefore: number;
    playerWinAfter: number;
    evalBefore?: { cp: number | null; mate: number | null };
    evalAfter?: { cp: number | null; mate: number | null };
    clockRemainingSec?: number | null;
    timeSpentSec?: number | null;
  }>;
}): AnalyzedGame {
  const analyzedMoves: AnalyzedMove[] = [];
  const keyMoments: KeyMoment[] = [];

  for (let i = 0; i < opts.moments.length; i++) {
    const spec = opts.moments[i]!;
    const chess = new Chess(spec.fenBefore);
    const parsed = parseUciMove(spec.playedUci)!;
    const playedMove = chess.move(parsed)!;
    const fenAfter = chess.fen();
    const ply = (spec.moveNumber - 1) * 2 + 1;

    const bestChess = new Chess(spec.fenBefore);
    const bestSanList: string[] = [];
    for (const uci of spec.bestPvUci) {
      const m = bestChess.move(parseUciMove(uci)!);
      if (m) bestSanList.push(m.san);
    }

    const refChess = new Chess(fenAfter);
    const refSanList: string[] = [];
    for (const uci of spec.refutationPvUci) {
      const m = refChess.move(parseUciMove(uci)!);
      if (m) refSanList.push(m.san);
    }

    const evalBefore = spec.evalBefore ?? { cp: 50, mate: null };
    const evalAfter = spec.evalAfter ?? { cp: -200, mate: null };

    analyzedMoves.push({
      ply,
      moveNumber: spec.moveNumber,
      color: 'white',
      san: playedMove.san,
      uci: spec.playedUci,
      fenBefore: spec.fenBefore,
      fenAfter,
      clockRemainingSec: spec.clockRemainingSec ?? 400,
      timeSpentSec: spec.timeSpentSec ?? 12,
      precomputedEvalAfter: null,
      evalBefore,
      evalAfter,
      playerWinBefore: spec.playerWinBefore,
      playerWinAfter: spec.playerWinAfter,
      winLoss: spec.winLoss,
      severity: spec.winLoss >= 20 ? 'blunder' : spec.winLoss >= 12 ? 'mistake' : 'inaccuracy',
      evalSource: 'stockfish-pass2',
    });

    keyMoments.push({
      gameId: opts.id,
      ply,
      moveNumber: spec.moveNumber,
      playerColor: 'white',
      fenBefore: spec.fenBefore,
      fenAfter,
      playedUci: spec.playedUci,
      playedSan: playedMove.san,
      bestUci: spec.bestPvUci[0] ?? spec.playedUci,
      bestSan: bestSanList[0] ?? playedMove.san,
      evalBefore,
      evalAfter,
      playerWinBefore: spec.playerWinBefore,
      playerWinAfter: spec.playerWinAfter,
      winLoss: spec.winLoss,
      severity: spec.winLoss >= 20 ? 'blunder' : spec.winLoss >= 12 ? 'mistake' : 'inaccuracy',
      bestLines: [
        {
          multipv: 1,
          depth: 16,
          cp: evalBefore.cp,
          mate: evalBefore.mate,
          pvUci: spec.bestPvUci,
          pvSan: bestSanList,
        },
      ],
      refutationLines:
        spec.refutationPvUci.length > 0
          ? [
              {
                multipv: 1,
                depth: 16,
                cp: evalAfter.cp,
                mate: evalAfter.mate,
                pvUci: spec.refutationPvUci,
                pvSan: refSanList,
              },
            ]
          : [],
      bestSecondGapWin: null,
      clockRemainingSec: spec.clockRemainingSec ?? 400,
      timeSpentSec: spec.timeSpentSec ?? 12,
    });
  }

  return {
    id: opts.id,
    platform: 'lichess',
    url: `https://lichess.org/${opts.id}`,
    playedAt: '2026-10-14T12:00:00.000Z',
    timeClass: 'rapid',
    initialTimeSec: 600,
    incrementSec: 0,
    playerColor: 'white',
    playerRating: 1550,
    opponentRating: 1540,
    opponentUsername: 'Opponent',
    result: opts.result,
    termination: 'normal',
    eco: opts.eco,
    openingName: opts.openingName,
    pgn: '',
    moves: [],
    hasPrecomputedEvals: false,
    engineVersion: ENGINE_VERSION,
    analyzedAt: '2026-10-14T12:05:00.000Z',
    analyzedMoves,
    keyMoments,
    peakPlayerWinChance: opts.peakPlayerWinChance,
    avgWinLoss: 15,
  };
}

describe('BLOWN_WINNING_POSITION & aggregator', () => {
  it('TP/FP: detectBlownWinningPosition triggers only when peak >= 88% and result !== win', () => {
    const endgameFen = '6k1/5ppp/8/8/8/4P3/5PPP/3R2K1 w - - 0 34';
    const blownGame = makeAnalyzedGameWithMoments({
      id: 'blown1',
      result: 'loss',
      peakPlayerWinChance: 93.4,
      eco: 'C50',
      openingName: 'Italian Game',
      moments: [
        {
          fenBefore: endgameFen,
          playedUci: 'd1d7',
          bestPvUci: ['g1f1'],
          refutationPvUci: ['g8f8'],
          moveNumber: 34,
          winLoss: 45,
          playerWinBefore: 93.4,
          playerWinAfter: 48.4,
        },
      ],
    });

    const blown = detectBlownWinningPosition(blownGame);
    expect(blown).not.toBeNull();
    expect(blown?.hit.subtype).toBe('BLOWN_WINNING_POSITION');

    // FP: peak >= 88% that ended in a win
    const wonGame = { ...blownGame, id: 'won1', result: 'win' as const };
    expect(detectBlownWinningPosition(wonGame)).toBeNull();
  });

  it('aggregates patterns sorted by totalWinLossImpact with unique exampleIds and valid Zod schema', () => {
    const game1 = makeAnalyzedGameWithMoments({
      id: 'g1',
      result: 'loss',
      peakPlayerWinChance: 92,
      eco: 'C50',
      openingName: 'Italian Game',
      moments: [
        {
          // Hanging piece left on f5
          fenBefore: 'r1bq1rk1/ppp2ppp/2n5/8/3N4/8/PPP2PPP/R2Q1RK1 w - - 0 10',
          playedUci: 'd4f5',
          bestPvUci: ['d4c6', 'b7c6'],
          refutationPvUci: ['c8f5'],
          moveNumber: 10,
          winLoss: 30,
          playerWinBefore: 92,
          playerWinAfter: 62,
        },
        {
          // Endgame error
          fenBefore: '6k1/5ppp/8/8/8/4P3/5PPP/3R2K1 w - - 0 34',
          playedUci: 'd1d7',
          bestPvUci: ['g1f1'],
          refutationPvUci: ['g8f8'],
          moveNumber: 34,
          winLoss: 15,
          playerWinBefore: 62,
          playerWinAfter: 47,
        },
      ],
    });

    const game2 = makeAnalyzedGameWithMoments({
      id: 'g2',
      result: 'win',
      peakPlayerWinChance: 99,
      eco: 'C50',
      openingName: 'Italian Game',
      moments: [
        {
          // Outward pawn capture
          fenBefore: '6k1/5ppp/8/8/8/6n1/5P1P/6K1 w - - 0 25',
          playedUci: 'f2g3',
          bestPvUci: ['h2g3'],
          refutationPvUci: ['g8f8'],
          moveNumber: 25,
          winLoss: 7,
          playerWinBefore: 85,
          playerWinAfter: 78,
        },
      ],
    });

    const { payload, examplesById } = aggregateReport([game1, game2], {
      username: 'TestUser',
      platform: 'lichess',
      timeClass: 'rapid',
    });

    // Validate strict Zod schema
    const validated = AggregatedReportPayloadSchema.parse(payload);
    expect(validated.playerMeta.gamesAnalyzed).toBe(2);
    expect(validated.conversionStats.winningPositionsReached).toBe(2);
    expect(validated.conversionStats.winningPositionsConverted).toBe(1);
    expect(validated.conversionStats.winningPositionsBlown).toBe(1);

    // Ranked descending by totalWinLossImpact
    for (let i = 1; i < validated.rankedPatterns.length; i++) {
      expect(validated.rankedPatterns[i - 1]!.totalWinLossImpact).toBeGreaterThanOrEqual(
        validated.rankedPatterns[i]!.totalWinLossImpact,
      );
    }

    // All exampleIds resolve cleanly in examplesById
    for (const rp of validated.rankedPatterns) {
      for (const ex of rp.examples) {
        expect(examplesById[ex.exampleId]).toBeDefined();
      }
    }
    for (const ow of validated.openingWeaknesses) {
      expect(examplesById[ow.example.exampleId]).toBeDefined();
    }
  });
});
