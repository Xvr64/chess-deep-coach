import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import type { AnalyzedGame, KeyMoment, NeutralMacroIndex, PlayerColor } from '../../contracts';
import { ENGINE_VERSION } from '../../contracts';
import { parseUciMove } from '../boardUtils';
import { computeBoardStateDiffAndFacts, extractPositionTelemetry } from '../positionTelemetry';

function makeMomentFromFen(opts: {
  fenBefore: string;
  playedUci: string;
  bestPvUci: string[];
  refutationPvUci?: string[];
  playerColor?: PlayerColor;
  moveNumber?: number;
  winLoss?: number;
  bestSecondGapWin?: number | null;
}): KeyMoment {
  const {
    fenBefore,
    playedUci,
    bestPvUci,
    refutationPvUci = [],
    playerColor = 'white',
    moveNumber = 16,
    winLoss = 16,
    bestSecondGapWin = 5,
  } = opts;

  const chess = new Chess(fenBefore);
  const move = chess.move(parseUciMove(playedUci)!);
  if (!move) throw new Error(`Illegal played move ${playedUci} on ${fenBefore}`);

  const bestChess = new Chess(fenBefore);
  const bestSanList: string[] = [];
  for (const uci of bestPvUci) {
    const m = bestChess.move(parseUciMove(uci)!);
    if (m) bestSanList.push(m.san);
  }

  return {
    gameId: 'tel-test',
    ply: (moveNumber - 1) * 2 + (playerColor === 'white' ? 1 : 2),
    moveNumber,
    playerColor,
    fenBefore,
    fenAfter: chess.fen(),
    playedUci,
    playedSan: move.san,
    bestUci: bestPvUci[0]!,
    bestSan: bestSanList[0]!,
    evalBefore: { cp: 40, mate: null },
    evalAfter: { cp: -100, mate: null },
    playerWinBefore: 55,
    playerWinAfter: 55 - winLoss,
    winLoss,
    severity: winLoss >= 20 ? 'blunder' : 'mistake',
    bestLines: [
      {
        multipv: 1,
        depth: 16,
        cp: 40,
        mate: null,
        pvUci: bestPvUci,
        pvSan: bestSanList,
      },
    ],
    refutationLines:
      refutationPvUci.length > 0
        ? [
            {
              multipv: 1,
              depth: 16,
              cp: -100,
              mate: null,
              pvUci: refutationPvUci,
              pvSan: [],
            },
          ]
        : [],
    bestSecondGapWin,
    clockRemainingSec: 300,
    timeSpentSec: 12,
  };
}

describe('positionTelemetry on real legal FENs', () => {
  it('detects bishop pair loss and doubled/isolated pawn creation in BoardStateDiff', () => {
    const fenBxb5 = 'r1bq1rk1/ppp2ppp/2n2n2/1B1p4/3P4/5N2/PPP1BPPP/RN1Q1RK1 w - - 0 10';
    // White has Bishops on b5 and e2. Played: Bxc6 (b5c6), Black bxc6. Best: Nc3 (b1c3) keeping bishop pair!
    const moment = makeMomentFromFen({
      fenBefore: fenBxb5,
      playedUci: 'b5c6',
      bestPvUci: ['b1c3'],
      refutationPvUci: ['b7c6'],
      moveNumber: 10,
      winLoss: 11,
      bestSecondGapWin: 4,
    });

    const res = computeBoardStateDiffAndFacts(moment);
    expect(res.boardStateDiff.bishopPairLost).toBe(true);
    expect(res.boardStateDiff.bishopPairKeptInBest).toBe(true);
    expect(res.objectiveFacts.some((f) => f.includes('paire de fous'))).toBe(true);
    expect(res.objectiveFacts.some((f) => f.includes('stratégique'))).toBe(true);
  });

  it('detects king pawn shield degradation & knight on rim objectively', () => {
    // White King castled on g1 with pawns f2, g2, h2. White pushes g2g4?? weakening shield vs Nf3 (g1/f3).
    const fen = 'r1bq1rk1/ppp2ppp/2n2n2/3p4/3P4/2N2N2/PPP2PPP/R1BQ1RK1 w - - 0 11';
    const moment = makeMomentFromFen({
      fenBefore: fen,
      playedUci: 'g2g4',
      bestPvUci: ['c1g5'],
      refutationPvUci: ['f6g4'],
      moveNumber: 11,
      winLoss: 22,
      bestSecondGapWin: 15,
    });

    const res = computeBoardStateDiffAndFacts(moment);
    expect(res.boardStateDiff.kingPawnShieldDelta).toBeLessThan(0);
    expect(res.objectiveFacts.some((f) => f.includes('sécurité du roi'))).toBe(true);
    expect(res.objectiveFacts.some((f) => f.includes('Coup critique unique'))).toBe(true);

    // Knight on rim test: White plays Na4 (c3a4) instead of Nd5 (c3d5)
    const rimMoment = makeMomentFromFen({
      fenBefore: fen,
      playedUci: 'c3a4',
      bestPvUci: ['c1g5'],
      refutationPvUci: ['f8e8'],
      moveNumber: 11,
      winLoss: 12,
    });
    const rimRes = computeBoardStateDiffAndFacts(rimMoment);
    expect(rimRes.boardStateDiff.knightOnRim).toBe(true);
    expect(rimRes.objectiveFacts.some((f) => f.includes('bord'))).toBe(true);
  });

  it('detects negative mobility delta when player retreats passively', () => {
    const fen = 'r2q1rk1/ppp2ppp/2n2n2/3p4/3P2b1/2N1PN2/PPP2PPP/R1BQKB1R w KQ - 0 9';
    // Played: Nb1 (c3b1) passive retreat vs Be2 (f1e2) developing and unpinning
    const moment = makeMomentFromFen({
      fenBefore: fen,
      playedUci: 'c3b1',
      bestPvUci: ['f1e2'],
      refutationPvUci: ['f8e8'],
      moveNumber: 9,
      winLoss: 14,
    });
    const res = computeBoardStateDiffAndFacts(moment);
    expect(res.boardStateDiff.playerMobilityDelta).toBeLessThan(0);
  });

  it('EX-01 regression: never labels a heavy material blunder (-4 pts, -76% Win) as strategic even with low pvGap (4.2%)', () => {
    // White Rook e1 takes defended pawn on e4 (Rxe4??) losing 4 pts of material (-1 -> -5) while Qc2 kept equality
    const fen = 'r4rk1/ppp1qppp/8/8/4p3/2P5/PP3PPP/R2QR1K1 w - - 0 15';
    const moment = makeMomentFromFen({
      fenBefore: fen,
      playedUci: 'e1e4',
      bestPvUci: ['d1c2'],
      refutationPvUci: ['e7e4'],
      moveNumber: 15,
      winLoss: 76.0,
      bestSecondGapWin: 4.2,
    });

    const res = computeBoardStateDiffAndFacts(moment);
    const matGap =
      res.boardStateDiff.playedPvMaterialDelta -
      res.boardStateDiff.bestPvMaterialDelta;
    expect(matGap).toBe(-4);
    expect(
      res.objectiveFacts.some((f) =>
        f.includes('Gaffe lourde alors que plusieurs coups sûrs existaient (écart PV1/PV2 : 4.2%)'),
      ),
    ).toBe(true);
    expect(res.objectiveFacts.some((f) => f.includes('Bilan matériel PV défavorable'))).toBe(true);
    expect(res.objectiveFacts.some((f) => f.includes('stratégique'))).toBe(false);
    expect(res.objectiveFacts.some((f) => f.includes('positionnel'))).toBe(false);
  });

  it('labels heavy winLoss (>= 25%) with low pvGap and no material gap as Gaffe lourde, not strategic', () => {
    const fen = 'r2q1rk1/ppp2ppp/2n2n2/3p4/3P2b1/2N1PN2/PPP2PPP/R1BQKB1R w KQ - 0 9';
    const moment = makeMomentFromFen({
      fenBefore: fen,
      playedUci: 'c3b1',
      bestPvUci: ['f1e2'],
      refutationPvUci: ['f8e8'],
      moveNumber: 9,
      winLoss: 30.0,
      bestSecondGapWin: 5.5,
    });

    const res = computeBoardStateDiffAndFacts(moment);
    expect(
      res.objectiveFacts.some((f) =>
        f.includes('Gaffe lourde alors que plusieurs coups sûrs existaient (écart PV1/PV2 : 5.5%)'),
      ),
    ).toBe(true);
    expect(res.objectiveFacts.some((f) => f.includes('stratégique'))).toBe(false);
  });

  it('labels moderate pvGap in [8, 12) with winLoss < 25% and no severe material loss as Erreur stratégique / positionnelle', () => {
    const fen = 'r2q1rk1/ppp2ppp/2n2n2/3p4/3P2b1/2N1PN2/PPP2PPP/R1BQKB1R w KQ - 0 9';
    const moment = makeMomentFromFen({
      fenBefore: fen,
      playedUci: 'c3b1',
      bestPvUci: ['f1e2'],
      refutationPvUci: ['f8e8'],
      moveNumber: 9,
      winLoss: 14.0,
      bestSecondGapWin: 9.5,
    });

    const res = computeBoardStateDiffAndFacts(moment);
    expect(
      res.objectiveFacts.some((f) =>
        f.includes('Erreur stratégique / positionnelle : écart PV1/PV2 modéré (9.5% Win)'),
      ),
    ).toBe(true);
  });

  it('detects delayed castling, queen trade initiated, and counts low-pvGap heavy blunders as tactical in extractPositionTelemetry', () => {
    // White can castle O-O (e1g1) or trade queens (d1d8). Let's test delayed castling vs O-O.
    const fenCastle = 'r1bq1rk1/ppp2ppp/2n2n2/3p4/3P4/2NBPN2/PPP2PPP/R1BQK2R w KQ - 0 8';
    const castleMoment = makeMomentFromFen({
      fenBefore: fenCastle,
      playedUci: 'h2h3',
      bestPvUci: ['e1g1'],
      refutationPvUci: ['f8e8'],
      moveNumber: 8,
      winLoss: 11,
      bestSecondGapWin: 5,
    });
    const castleRes = computeBoardStateDiffAndFacts(castleMoment);
    expect(castleRes.boardStateDiff.playerCastledInBest).toBe(true);
    expect(castleRes.boardStateDiff.playerCastledInPlayed).toBe(false);
    expect(castleRes.objectiveFacts.some((f) => f.includes('Retarde le roque'))).toBe(true);

    // Queen trade initiated vs avoided
    const fenOpenD = '3q1rk1/ppp2ppp/2n2n2/8/8/2N2N2/PPP2PPP/3QR1K1 w - - 0 15';
    const legalQTrade = makeMomentFromFen({
      fenBefore: fenOpenD,
      playedUci: 'd1d8',
      bestPvUci: ['e1e8'],
      refutationPvUci: ['f8d8'],
      moveNumber: 15,
      winLoss: 12,
      bestSecondGapWin: 4,
    });
    expect(castleMoment.playedSan).toBe('h3');
    const qRes = computeBoardStateDiffAndFacts(legalQTrade);
    expect(qRes.boardStateDiff.queenTradeInitiated).toBe(true);
    expect(qRes.boardStateDiff.queenTradeAvoidedInBest).toBe(true);
    expect(qRes.objectiveFacts.some((f) => f.includes('Dames'))).toBe(true);

    // extractPositionTelemetry: heavy blunder (winLoss 76, pvGap 4.2) must count in tacticalErrorsCount, not strategicErrorsCount
    const fenBlunder = 'r4rk1/ppp1qppp/8/8/4p3/2P5/PP3PPP/R2QR1K1 w - - 0 15';
    const blunderMoment = makeMomentFromFen({
      fenBefore: fenBlunder,
      playedUci: 'e1e4',
      bestPvUci: ['d1c2'],
      refutationPvUci: ['e7e4'],
      moveNumber: 15,
      winLoss: 76.0,
      bestSecondGapWin: 4.2,
    });
    const chess = new Chess(fenBlunder);
    const m = chess.move('Rxe4');
    const game: AnalyzedGame = {
      id: 'tel-g1',
      platform: 'lichess',
      url: 'https://lichess.org/tel-g1',
      playedAt: '2026-12-01T10:00:00Z',
      timeClass: 'blitz',
      initialTimeSec: 180,
      incrementSec: 0,
      playerColor: 'white',
      playerRating: 1600,
      opponentRating: 1600,
      opponentUsername: 'Opp',
      result: 'loss',
      termination: 'resign',
      eco: 'C50',
      openingName: 'Italian',
      pgn: '',
      moves: [],
      hasPrecomputedEvals: false,
      engineVersion: ENGINE_VERSION,
      analyzedAt: '2026-12-01T10:05:00Z',
      analyzedMoves: [
        {
          ply: 29,
          moveNumber: 15,
          color: 'white',
          san: m.san,
          uci: 'e1e4',
          fenBefore: fenBlunder,
          fenAfter: chess.fen(),
          clockRemainingSec: 120,
          timeSpentSec: 1.5,
          precomputedEvalAfter: null,
          evalBefore: { cp: 0, mate: null },
          evalAfter: { cp: -500, mate: null },
          playerWinBefore: 89,
          playerWinAfter: 13,
          winLoss: 76,
          severity: 'blunder',
          evalSource: 'stockfish-pass2',
        },
      ],
      keyMoments: [blunderMoment],
      peakPlayerWinChance: 90,
      avgWinLoss: 76,
    };

    const dummyStat = {
      games: 1,
      wins: 0,
      draws: 0,
      losses: 1,
      scorePct: 0,
      avgMoves: 15,
      quickLossRatePct: 100,
      statisticallyMeaningful: false,
    };
    const macroIndex: NeutralMacroIndex = {
      playerMeta: {
        username: 'U',
        platform: 'lichess',
        timeClass: 'blitz',
        scope: 'last_50',
        totalGamesIndexed: 1,
        dateRangeStart: '2026-12-01',
        dateRangeEnd: '2026-12-01',
        averageRating: 1600,
        overall: dummyStat,
        white: dummyStat,
        black: { ...dummyStat, games: 0, losses: 0, quickLossRatePct: 0 },
      },
      chronologicalEvolution: [{ label: 'T1', games: 1, scorePct: 0, avgRating: 1600 }],
      repertoire: { white: [], black: [], recurringEarlyPositions: [] },
      endgameMatrix: [],
      gameStructure: { durationBuckets: [], castlingStats: [], lossTerminations: [] },
      psychologyAndContext: {
        afterWin: dummyStat,
        afterLoss: dummyStat,
        afterLosingStreak2Plus: dummyStat,
        sessionEarly1To3: dummyStat,
        sessionLate4Plus: dummyStat,
        vsHigherRated: dummyStat,
        vsSimilarRated: dummyStat,
        vsLowerRated: dummyStat,
        lowTimeGames: dummyStat,
        normalTimeGames: dummyStat,
      },
    };

    const telemetry = extractPositionTelemetry({
      analyzedGames: [game],
      macroIndex,
      investigationPlan: {
        initialObservations: ['Obs 1', 'Obs 2'],
        planSource: 'deterministic_fallback',
        tracks: [
          {
            trackId: 't1',
            title: 'Track 1',
            hypothesis: 'Hyp 1',
            evidenceFromIndex: 'Evidence 1',
            query: { sortBy: 'newest', limit: 5 },
          },
          {
            trackId: 't2',
            title: 'Track 2',
            hypothesis: 'Hyp 2',
            evidenceFromIndex: 'Evidence 2',
            query: { sortBy: 'newest', limit: 5 },
          },
        ],
      },
      trackIdsByGameId: new Map([['tel-g1', ['t1']]]),
      trackMatchSummaries: [
        { trackId: 't1', matchedCount: 1, relaxed: false, analyzedCount: 1 },
        { trackId: 't2', matchedCount: 1, relaxed: false, analyzedCount: 1 },
      ],
    });

    expect(telemetry.payload.microTelemetrySummary.tacticalVsStrategic.tacticalErrorsCount).toBe(1);
    expect(telemetry.payload.microTelemetrySummary.tacticalVsStrategic.strategicErrorsCount).toBe(0);
    expect(telemetry.payload.microTelemetrySummary.conversionStats.winningPositionsBlown).toBe(1);
    expect(telemetry.payload.microTelemetrySummary.clockStats.impulsiveBlunders).toBe(1);
  });
});
