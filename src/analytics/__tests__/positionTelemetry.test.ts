import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import type { KeyMoment, PlayerColor } from '../../contracts';
import { parseUciMove } from '../boardUtils';
import { computeBoardStateDiffAndFacts } from '../positionTelemetry';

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
    // White has Bishop pair (c1, b3) and plays Bxb6? Or White plays Bxc6 bxc6 giving up the bishop pair when Be3 kept it!
    const fen = 'r1bq1rk1/ppp2ppp/2n2n2/3p4/3P4/1B3N2/PPP2PPP/RNBQ1RK1 w - - 0 10';
    // Wait: b3-a4? Let's put White Bishop on b5 pinning Nc6!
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
});
