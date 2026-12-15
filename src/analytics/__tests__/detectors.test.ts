import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import type {
  AnalyzedMove,
  GameResult,
  KeyMoment,
  PlayerColor,
  PvLine,
  RawEval,
  TimeClass,
} from '../../contracts';
import { parseUciMove } from '../boardUtils';
import { detectEdgePawnCapture } from '../detectors/edgePawnCapture';
import { detectEndgameTechnique } from '../detectors/endgameConversion';
import { detectForcedMate } from '../detectors/forcedMate';
import { detectFork } from '../detectors/fork';
import { detectHangingPiece } from '../detectors/hangingPiece';
import { detectOpeningAndKingSafety } from '../detectors/openingAndKingSafety';
import { detectPinOrSkewer } from '../detectors/pinSkewer';
import { detectTimeManagement } from '../detectors/timeTrouble';
import { detectPhase } from '../phases';
import type { KeyMomentContext } from '../types';

function uciListToSan(fen: string, pvUci: string[]): string[] {
  const chess = new Chess(fen);
  const sans: string[] = [];
  for (const uci of pvUci) {
    const parsed = parseUciMove(uci);
    if (!parsed) break;
    const m = chess.move(parsed);
    if (!m) break;
    sans.push(m.san);
  }
  return sans;
}

interface BuildCtxInput {
  fenBefore: string;
  playedUci: string;
  bestPvUci: string[];
  refutationPvUci?: string[];
  secondPvUci?: string[];
  playerColor?: PlayerColor;
  moveNumber?: number;
  ply?: number;
  winLoss?: number;
  evalBefore?: RawEval;
  evalAfter?: RawEval;
  timeClass?: TimeClass;
  initialTimeSec?: number;
  incrementSec?: number;
  clockRemainingSec?: number | null;
  timeSpentSec?: number | null;
  eco?: string | null;
  openingName?: string | null;
  previousMove?: AnalyzedMove | null;
  result?: GameResult;
}

function buildCtx(input: BuildCtxInput): KeyMomentContext {
  const {
    fenBefore,
    playedUci,
    bestPvUci,
    refutationPvUci = [],
    secondPvUci,
    playerColor = 'white',
    moveNumber = 15,
    ply = (moveNumber - 1) * 2 + (playerColor === 'white' ? 1 : 2),
    winLoss = 22,
    evalBefore = { cp: 50, mate: null },
    evalAfter = { cp: -200, mate: null },
    timeClass = 'rapid',
    initialTimeSec = 600,
    incrementSec = 0,
    clockRemainingSec = 420,
    timeSpentSec = 10,
    eco = 'C50',
    openingName = 'Italian Game',
    previousMove = null,
    result = 'loss',
  } = input;

  const chess = new Chess(fenBefore);
  const parsedPlayed = parseUciMove(playedUci);
  if (!parsedPlayed) throw new Error(`Invalid playedUci: ${playedUci}`);
  const playedMove = chess.move(parsedPlayed);
  if (!playedMove) throw new Error(`Illegal playedUci ${playedUci} on ${fenBefore}`);
  const fenAfter = chess.fen();

  const bestSanList = uciListToSan(fenBefore, bestPvUci);
  const bestUci = bestPvUci[0] ?? playedUci;
  const bestSan = bestSanList[0] ?? playedMove.san;

  const bestLines: PvLine[] = [
    {
      multipv: 1,
      depth: 16,
      cp: evalBefore.cp,
      mate: evalBefore.mate,
      pvUci: bestPvUci,
      pvSan: bestSanList,
    },
  ];
  if (secondPvUci) {
    bestLines.push({
      multipv: 2,
      depth: 16,
      cp: evalBefore.cp !== null ? evalBefore.cp - 80 : 0,
      mate: null,
      pvUci: secondPvUci,
      pvSan: uciListToSan(fenBefore, secondPvUci),
    });
  }

  const refutationLines: PvLine[] =
    refutationPvUci.length > 0
      ? [
          {
            multipv: 1,
            depth: 16,
            cp: evalAfter.cp,
            mate: evalAfter.mate,
            pvUci: refutationPvUci,
            pvSan: uciListToSan(fenAfter, refutationPvUci),
          },
        ]
      : [];

  const moment: KeyMoment = {
    gameId: 'test-game-1',
    ply,
    moveNumber,
    playerColor,
    fenBefore,
    fenAfter,
    playedUci,
    playedSan: playedMove.san,
    bestUci,
    bestSan,
    evalBefore,
    evalAfter,
    playerWinBefore: 55,
    playerWinAfter: Math.max(0, 55 - winLoss),
    winLoss,
    severity: winLoss >= 20 ? 'blunder' : winLoss >= 12 ? 'mistake' : 'inaccuracy',
    bestLines,
    refutationLines,
    bestSecondGapWin: null,
    clockRemainingSec,
    timeSpentSec,
  };

  return {
    moment,
    game: {
      id: 'test-game-1',
      url: 'https://lichess.org/testgame1',
      platform: 'lichess',
      timeClass,
      initialTimeSec,
      incrementSec,
      playerColor,
      eco,
      openingName,
      result,
      peakPlayerWinChance: 70,
    },
    phase: detectPhase(fenBefore, moveNumber),
    previousMove,
  };
}

describe('1. HANGING_PIECE detector', () => {
  it('TP1: detects LEFT_HANGING when player leaves a knight undefended and opponent captures it', () => {
    const fenWithBc8 = 'r1bq1rk1/ppp2ppp/2n5/8/3N4/8/PPP2PPP/R2Q1RK1 w - - 0 14';
    const ctx1 = buildCtx({
      fenBefore: fenWithBc8,
      playedUci: 'd4f5',
      bestPvUci: ['d4c6', 'b7c6'],
      refutationPvUci: ['c8f5'],
      winLoss: 24,
    });
    const hit = detectHangingPiece(ctx1);
    expect(hit).not.toBeNull();
    expect(hit?.patternId).toBe('HANGING_PIECE');
    expect(hit?.subtype).toBe('LEFT_HANGING');
  });

  it('TP2: detects MISSED_FREE_PIECE when an undefended enemy piece could be captured for free', () => {
    // Black left a Bishop undefended on b4; White plays a3 instead of Rxb4, allowing Black to retreat Bf8
    const fen = '6k1/5ppp/8/8/1b6/8/P4PPP/1R4K1 w - - 0 25';
    const ctx = buildCtx({
      fenBefore: fen,
      playedUci: 'a2a3',
      bestPvUci: ['b1b4'],
      refutationPvUci: ['b4f8'],
      winLoss: 28,
      moveNumber: 25,
    });
    const hit = detectHangingPiece(ctx);
    expect(hit).not.toBeNull();
    expect(hit?.patternId).toBe('HANGING_PIECE');
    expect(hit?.subtype).toBe('MISSED_FREE_PIECE');
  });

  it('FP1: does NOT trigger when best move also leaves the same piece en prise (justified sacrifice)', () => {
    // White Knight on f5 is attacked by c8 bishop, best move is Re1 (leaving Nf5 en prise as tactical sacrifice), played move is a3
    const fen = 'r1bq1rk1/ppp2ppp/2n5/5N2/8/8/PPP2PPP/R2QR1K1 w - - 0 15';
    const ctx = buildCtx({
      fenBefore: fen,
      playedUci: 'a2a3',
      bestPvUci: ['e1e7', 'c8f5'], // best line leaves f5 to be taken by Bxf5
      refutationPvUci: ['c8f5'],
      winLoss: 15,
    });
    const hit = detectHangingPiece(ctx);
    expect(hit).toBeNull();
  });

  it('FP2: does NOT trigger on immediate mate-in-1 (owned by FORCED_MATE)', () => {
    const mateIn1Fen = '6k1/5ppp/8/q7/8/8/5PPP/4R1K1 w - - 0 30';
    const ctxMate = buildCtx({
      fenBefore: mateIn1Fen,
      playedUci: 'g2g3',
      bestPvUci: ['e1f1'],
      refutationPvUci: ['a5e1'], // Qxe1#
      evalBefore: { cp: 0, mate: null },
      evalAfter: { cp: null, mate: -1 },
      winLoss: 50,
    });
    const hit = detectHangingPiece(ctxMate);
    expect(hit).toBeNull();
  });
});

describe('2. FORK detector', () => {
  it('TP1: detects MISSED_FORK when Stockfish best move is a safe knight fork on K+R', () => {
    // White Knight on e5 can play Nxf7?? Wait: f7 defended by Rxf7. Make f7 undefended!
    // White Knight on e5, Black King on g8, Black Queen on d8 -> Nxf7 attacks Qd8 and h8 Rook? Or Knight on d5 -> Nc7 forking Qa8 and Re8!
    // Cleanest: White Knight on f5, Black King on g8, Black Rook on c8, Black Queen on d6. Wait: Ne7+ forks Kg8 and Rc8! Let's check e7 is safe (not attacked by d8/f8).
    const fen = '2r3k1/5ppp/3q4/5N2/8/8/5PPP/6K1 w - - 0 28';
    const ctx = buildCtx({
      fenBefore: fen,
      playedUci: 'g1f1',
      bestPvUci: ['f5e7', 'g8h8', 'e7c8'],
      refutationPvUci: ['d6d1'],
      winLoss: 35,
      moveNumber: 28,
    });
    const hit = detectFork(ctx);
    expect(hit).not.toBeNull();
    expect(hit?.patternId).toBe('FORK');
    expect(hit?.subtype).toBe('MISSED_FORK');
  });

  it('TP2: detects ALLOWED_FORK when opponent plays a knight fork after player move', () => {
    const fenFork = '6k1/5ppp/8/8/3n4/8/5PPP/R3Q1K1 w - - 0 25';
    const ctx2 = buildCtx({
      fenBefore: fenFork,
      playedUci: 'h2h3',
      bestPvUci: ['e1d2'],
      refutationPvUci: ['d4c2', 'e1e5', 'c2a1'],
      winLoss: 30,
      moveNumber: 25,
    });
    const hit = detectFork(ctx2);
    expect(hit).not.toBeNull();
    expect(hit?.patternId).toBe('FORK');
    expect(hit?.subtype).toBe('ALLOWED_FORK');
  });

  it('FP1: does NOT trigger if the "forking" piece is immediately captured for free', () => {
    // White Knight on e5 moves to c6 attacking Qa7 and Rd8, BUT Black pawn on b7 captures bxc6 cleanly!
    const fen = '3r2k1/qp3ppp/8/4N3/8/8/5PPP/6K1 w - - 0 25';
    const ctx = buildCtx({
      fenBefore: fen,
      playedUci: 'g1f1',
      bestPvUci: ['e5c6', 'b7c6'], // PV net gain = -3!
      refutationPvUci: ['d8d1'],
      winLoss: 20,
      moveNumber: 25,
    });
    const hit = detectFork(ctx);
    expect(hit).toBeNull();
  });

  it('FP2: does NOT trigger when a Queen attacks 2 defended pieces of lower/equal value', () => {
    // White Queen moves to d4 attacking Black Rook on d8 (defended by Kg8? put on f8/g8) and Black Bishop on a4 (defended by b5 pawn)
    const fen = '3r1rk1/5ppp/8/1p6/b7/8/3Q1PPP/6K1 w - - 0 25';
    const ctx = buildCtx({
      fenBefore: fen,
      playedUci: 'g1f1',
      bestPvUci: ['d2d4'], // Qd4 attacks Rd8 (defended by Rf8) and Ba4 (defended by b5), val(Q)=9 >= all targets!
      refutationPvUci: ['d8d4'],
      winLoss: 15,
      moveNumber: 25,
    });
    const hit = detectFork(ctx);
    expect(hit).toBeNull();
  });
});

describe('3. PIN_OR_SKEWER detector', () => {
  it('TP1: detects MISSED_PIN when Bishop could pin Knight to King', () => {
    // White Bishop on a3 can play Bb2 pinning Black Knight on f6 to Black King on g7 (b2-c3-d4-e5-f6-g7)
    const fenPin = '8/6kp/5n2/8/8/B7/5PPP/6K1 w - - 0 25';
    const ctx = buildCtx({
      fenBefore: fenPin,
      playedUci: 'g1f1',
      bestPvUci: ['a3b2', 'h7h5', 'b2f6'],
      refutationPvUci: ['f6d5'],
      winLoss: 25,
      moveNumber: 25,
    });
    const hit = detectPinOrSkewer(ctx);
    expect(hit).not.toBeNull();
    expect(hit?.patternId).toBe('PIN_OR_SKEWER');
    expect(hit?.subtype).toBe('MISSED_PIN');
  });

  it('TP2: detects ALLOWED_SKEWER when player allows opponent Rook to skewer King and Rook', () => {
    // White King on c5, White Rook on h5 (Wait: 5th rank! Black Rook on a1 plays Ra5+ skewering Kc5 and Rh5!).
    const fen = '6k1/5ppp/8/2K4R/8/8/8/r7 w - - 0 35';
    const ctx = buildCtx({
      fenBefore: fen,
      playedUci: 'h2h3' in { h2h3: 0 } ? 'c5b5' : 'c5b5', // Kb5 doesn't block a-file; Ra5+ still skewers Kb5 and Rh5!
      bestPvUci: ['c5b4'],
      refutationPvUci: ['a1a5', 'b5c6', 'a5h5'],
      winLoss: 35,
      moveNumber: 35,
    });
    const hit = detectPinOrSkewer(ctx);
    expect(hit).not.toBeNull();
    expect(hit?.patternId).toBe('PIN_OR_SKEWER');
    expect(hit?.subtype).toBe('ALLOWED_SKEWER');
  });

  it('FP1: does NOT trigger when slider commits suicide on an undefended square', () => {
    // White Rook on a1 moves to a5 aligning Black Knight on d5 and Black King on g5, BUT Black pawn on b6 captures bxa5!
    const fen = '8/8/1p6/3n2k1/8/8/8/R5K1 w - - 0 30';
    const ctx = buildCtx({
      fenBefore: fen,
      playedUci: 'g1f1',
      bestPvUci: ['a1a5', 'b6a5'],
      refutationPvUci: ['d5e3'],
      winLoss: 15,
      moveNumber: 30,
    });
    const hit = detectPinOrSkewer(ctx);
    expect(hit).toBeNull();
  });

  it('FP2: does NOT trigger when winLoss < 10', () => {
    const fenPin = '8/7p/6k1/5n2/8/8/2B2PPP/6K1 w - - 0 25';
    const ctx = buildCtx({
      fenBefore: fenPin,
      playedUci: 'g1f1',
      bestPvUci: ['c2e4'],
      winLoss: 5.5,
      moveNumber: 25,
    });
    const hit = detectPinOrSkewer(ctx);
    expect(hit).toBeNull();
  });
});

describe('4. FORCED_MATE detector', () => {
  it('TP1: detects MISSED_MATE when player had mate in <= 5 and lost it', () => {
    const fen = '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 30';
    const ctx = buildCtx({
      fenBefore: fen,
      playedUci: 'g1f1',
      bestPvUci: ['e1e8'],
      evalBefore: { cp: null, mate: 1 },
      evalAfter: { cp: 50, mate: null },
      winLoss: 45,
    });
    const hit = detectForcedMate(ctx);
    expect(hit).not.toBeNull();
    expect(hit?.patternId).toBe('FORCED_MATE');
    expect(hit?.subtype).toBe('MISSED_MATE');
  });

  it('TP2: detects ALLOWED_MATE when player blunders into forced mate in <= 5', () => {
    const fen = '6k1/5ppp/8/q7/8/8/5PPP/4R1K1 w - - 0 30';
    const ctx = buildCtx({
      fenBefore: fen,
      playedUci: 'g2g3',
      bestPvUci: ['e1f1'],
      refutationPvUci: ['a5e1'],
      evalBefore: { cp: 0, mate: null },
      evalAfter: { cp: null, mate: -1 },
      winLoss: 50,
    });
    const hit = detectForcedMate(ctx);
    expect(hit).not.toBeNull();
    expect(hit?.patternId).toBe('FORCED_MATE');
    expect(hit?.subtype).toBe('ALLOWED_MATE');
  });

  it('FP1: does NOT trigger if forced mate is > 5 moves away', () => {
    const fen = '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 30';
    const ctx = buildCtx({
      fenBefore: fen,
      playedUci: 'g1f1',
      bestPvUci: ['e1e7'],
      evalBefore: { cp: null, mate: 8 },
      evalAfter: { cp: 300, mate: null },
      winLoss: 15,
    });
    const hit = detectForcedMate(ctx);
    expect(hit).toBeNull();
  });

  it('FP2: does NOT trigger if opponent ALREADY had mate in <= 5 before the move', () => {
    const fen = '6k1/5ppp/8/q7/8/8/5PPP/4R1K1 w - - 0 30';
    const ctx = buildCtx({
      fenBefore: fen,
      playedUci: 'g2g3',
      bestPvUci: ['e1e2'],
      evalBefore: { cp: null, mate: -3 },
      evalAfter: { cp: null, mate: -1 },
      winLoss: 0,
    });
    const hit = detectForcedMate(ctx);
    expect(hit).toBeNull();
  });
});

describe('5. EDGE_PAWN_CAPTURE detector', () => {
  it('TP1: detects OUTWARD_PAWN_CAPTURE for White playing fxg3 instead of hxg3 (winLoss >= 6)', () => {
    // White has pawns on f2 and h2; Black has piece on g3. hxg3 moves toward center (h->g, dist 3->2); fxg3 moves away (f->g, dist 1->2).
    const fen = '6k1/5ppp/8/8/8/6n1/5P1P/6K1 w - - 0 25';
    const ctx = buildCtx({
      fenBefore: fen,
      playedUci: 'f2g3',
      bestPvUci: ['h2g3'],
      winLoss: 7.5,
      moveNumber: 25,
    });
    const hit = detectEdgePawnCapture(ctx);
    expect(hit).not.toBeNull();
    expect(hit?.patternId).toBe('EDGE_PAWN_CAPTURE');
    expect(hit?.subtype).toBe('OUTWARD_PAWN_CAPTURE');
  });

  it('TP2: detects OUTWARD_PAWN_CAPTURE for Black playing cxb6 instead of axb6', () => {
    // Black pawns on a7 and c7, White knight on b6. axb6 moves toward center (dist 3->2), cxb6 moves away (dist 1->2).
    const fen = '6k1/p1p5/1N6/8/8/8/8/6K1 b - - 0 25';
    const ctx = buildCtx({
      fenBefore: fen,
      playerColor: 'black',
      playedUci: 'c7b6',
      bestPvUci: ['a7b6'],
      winLoss: 8,
      moveNumber: 25,
    });
    const hit = detectEdgePawnCapture(ctx);
    expect(hit).not.toBeNull();
    expect(hit?.patternId).toBe('EDGE_PAWN_CAPTURE');
  });

  it('FP1: does NOT trigger when outward pawn capture was the only legal pawn capture', () => {
    // Only f2 pawn exists (no h2 pawn)
    const fen = '6k1/5ppp/8/8/8/6n1/5P2/6K1 w - - 0 25';
    const ctx = buildCtx({
      fenBefore: fen,
      playedUci: 'f2g3',
      bestPvUci: ['g1h2'],
      winLoss: 10,
      moveNumber: 25,
    });
    const hit = detectEdgePawnCapture(ctx);
    expect(hit).toBeNull();
  });

  it('FP2: does NOT trigger when outward capture is Stockfish best move or winLoss < 6', () => {
    const fen = '6k1/5ppp/8/8/8/6n1/5P1P/6K1 w - - 0 25';
    const ctxLowLoss = buildCtx({
      fenBefore: fen,
      playedUci: 'f2g3',
      bestPvUci: ['h2g3'],
      winLoss: 4.5,
      moveNumber: 25,
    });
    expect(detectEdgePawnCapture(ctxLowLoss)).toBeNull();

    const ctxBestSame = buildCtx({
      fenBefore: fen,
      playedUci: 'f2g3',
      bestPvUci: ['f2g3'],
      winLoss: 8,
      moveNumber: 25,
    });
    expect(detectEdgePawnCapture(ctxBestSame)).toBeNull();
  });
});

describe('6. OPENING_AND_KING_SAFETY detector', () => {
  it('TP1: detects OPENING_MISTAKE up to move 12 and captures ECO + normalizedFen', () => {
    const fen = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';
    const ctx = buildCtx({
      fenBefore: fen,
      playedUci: 'd2d3',
      bestPvUci: ['c2c3'],
      moveNumber: 4,
      winLoss: 12,
      eco: 'C50',
      openingName: 'Italian Game',
    });
    const hit = detectOpeningAndKingSafety(ctx);
    expect(hit).not.toBeNull();
    expect(hit?.patternId).toBe('OPENING_AND_KING_SAFETY');
    expect(hit?.subtype).toBe('OPENING_MISTAKE');
    expect(hit?.eco).toBe('C50');
    expect(hit?.normalizedFen).toBe(
      'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq -',
    );
  });

  it('TP2: detects DELAYED_CASTLING_EXPOSED_KING on moves 8..16 with open central file and O-O best', () => {
    // Move 10: White King on e1, e-file open (no White e-pawn), White plays a3 instead of O-O
    const fen = 'r1bq1rk1/ppp2ppp/2n2n2/3p4/1bBP4/2N2N2/PP3PPP/R1BQK2R w KQ - 0 10';
    const ctx = buildCtx({
      fenBefore: fen,
      playedUci: 'a2a3',
      bestPvUci: ['e1g1'],
      refutationPvUci: ['f8e8'], // Re8+!
      moveNumber: 10,
      winLoss: 16,
    });
    const hit = detectOpeningAndKingSafety(ctx);
    expect(hit).not.toBeNull();
    expect(hit?.patternId).toBe('OPENING_AND_KING_SAFETY');
    expect(hit?.subtype).toBe('DELAYED_CASTLING_EXPOSED_KING');
  });

  it('FP1: does NOT trigger after move 12 if king is already castled', () => {
    const fen = 'r1bq1rk1/ppp2ppp/2n2n2/3p4/1bBP4/2N2N2/PP3PPP/R1BQ1RK1 w - - 0 14';
    const ctx = buildCtx({
      fenBefore: fen,
      playedUci: 'a2a3',
      bestPvUci: ['c1g5'],
      moveNumber: 14,
      winLoss: 15,
    });
    const hit = detectOpeningAndKingSafety(ctx);
    expect(hit).toBeNull();
  });

  it('FP2: does NOT trigger if winLoss < 10 in the opening', () => {
    const fen = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';
    const ctx = buildCtx({
      fenBefore: fen,
      playedUci: 'd2d3',
      bestPvUci: ['c2c3'],
      moveNumber: 4,
      winLoss: 7,
    });
    const hit = detectOpeningAndKingSafety(ctx);
    expect(hit).toBeNull();
  });
});

describe('7. TIME_MANAGEMENT detector', () => {
  const neutralFen = 'r2q1rk1/ppp2ppp/2n2n2/3p4/1bBP4/2N2N2/PP3PPP/R1BQ1RK1 w - - 0 14';

  it('TP1: detects TIME_TROUBLE_BLUNDER when clock < zeitnot threshold in Blitz and winLoss >= 15', () => {
    const ctx = buildCtx({
      fenBefore: neutralFen,
      playedUci: 'a2a3',
      bestPvUci: ['c1g5'],
      timeClass: 'blitz',
      initialTimeSec: 180,
      clockRemainingSec: 22, // < 35s blitz floor
      timeSpentSec: 5,
      winLoss: 20,
    });
    const hit = detectTimeManagement(ctx);
    expect(hit).not.toBeNull();
    expect(hit?.patternId).toBe('TIME_MANAGEMENT');
    expect(hit?.subtype).toBe('TIME_TROUBLE_BLUNDER');
  });

  it('TP2: detects IMPULSIVE_BLUNDER when < 3s spent in Rapid with > 40% clock remaining and winLoss >= 18', () => {
    const ctx = buildCtx({
      fenBefore: neutralFen,
      playedUci: 'a2a3',
      bestPvUci: ['c1g5'],
      timeClass: 'rapid',
      initialTimeSec: 600,
      clockRemainingSec: 480, // 80% left
      timeSpentSec: 1.8, // < 3s
      winLoss: 22,
      moveNumber: 14,
    });
    const hit = detectTimeManagement(ctx);
    expect(hit).not.toBeNull();
    expect(hit?.patternId).toBe('TIME_MANAGEMENT');
    expect(hit?.subtype).toBe('IMPULSIVE_BLUNDER');
  });

  it('FP1: does NOT flag an obvious forced recapture played under 3 seconds as IMPULSIVE_BLUNDER', () => {
    // Opponent just captured White Knight on d4 with Nxd4, and White recaptured Qxd4 in 1.5s
    const prevFen = 'r2q1rk1/ppp2ppp/2n5/8/3N4/8/PPP2PPP/R2Q1RK1 b - - 0 13';
    const afterPrevFen = 'r2q1rk1/ppp2ppp/8/8/3n4/8/PPP2PPP/R2Q1RK1 w - - 0 14';
    const prevMove: AnalyzedMove = {
      ply: 26,
      moveNumber: 13,
      color: 'black',
      san: 'Nxd4',
      uci: 'c6d4',
      fenBefore: prevFen,
      fenAfter: afterPrevFen,
      clockRemainingSec: 450,
      timeSpentSec: 4,
      precomputedEvalAfter: null,
      evalBefore: { cp: 0, mate: null },
      evalAfter: { cp: 0, mate: null },
      playerWinBefore: 50,
      playerWinAfter: 50,
      winLoss: 0,
      severity: 'ok',
      evalSource: 'stockfish-pass1',
    };

    const ctx = buildCtx({
      fenBefore: afterPrevFen,
      playedUci: 'd1d4', // Qxd4 recapture
      bestPvUci: ['d1d4'], // or c2d4 etc.
      timeClass: 'rapid',
      initialTimeSec: 600,
      clockRemainingSec: 480,
      timeSpentSec: 1.5,
      winLoss: 20,
      moveNumber: 14,
      previousMove: prevMove,
    });
    const hit = detectTimeManagement(ctx);
    expect(hit).toBeNull();
  });

  it('FP2: does NOT trigger when clock is healthy and >= 3 seconds were spent', () => {
    const ctx = buildCtx({
      fenBefore: neutralFen,
      playedUci: 'a2a3',
      bestPvUci: ['c1g5'],
      timeClass: 'rapid',
      initialTimeSec: 600,
      clockRemainingSec: 350, // > 90s
      timeSpentSec: 12,
      winLoss: 25,
    });
    const hit = detectTimeManagement(ctx);
    expect(hit).toBeNull();
  });
});

describe('8. ENDGAME_AND_CONVERSION detector', () => {
  it('TP1: detects ENDGAME_TECHNIQUE_ERROR in rook endgame when winLoss >= 12', () => {
    const endgameFen = '6k1/5ppp/8/8/8/4P3/5PPP/3R2K1 w - - 0 34';
    const ctx = buildCtx({
      fenBefore: endgameFen,
      playedUci: 'd1d7',
      bestPvUci: ['g1f1'],
      moveNumber: 34,
      winLoss: 15,
    });
    const hit = detectEndgameTechnique(ctx);
    expect(hit).not.toBeNull();
    expect(hit?.patternId).toBe('ENDGAME_AND_CONVERSION');
    expect(hit?.subtype).toBe('ENDGAME_TECHNIQUE_ERROR');
  });

  it('TP2: detects ENDGAME_TECHNIQUE_ERROR in queenless <= 16 material endgame', () => {
    const queenlessEndgame = 'r4rk1/pp3ppp/2n1b3/8/8/2N1B3/PP3PPP/R4RK1 w - - 0 22';
    const ctx = buildCtx({
      fenBefore: queenlessEndgame,
      playedUci: 'a2a3',
      bestPvUci: ['f1d1'],
      moveNumber: 22,
      winLoss: 14,
    });
    const hit = detectEndgameTechnique(ctx);
    expect(hit).not.toBeNull();
    expect(hit?.subtype).toBe('ENDGAME_TECHNIQUE_ERROR');
  });

  it('FP1: does NOT trigger in middlegame positions with queens and > 16 material', () => {
    const midFen = 'r2q1rk1/pp2ppbp/2np1np1/8/3NP3/2N1BP2/PPPQ2PP/R3KB1R w KQ - 2 18';
    const ctx = buildCtx({
      fenBefore: midFen,
      playedUci: 'a2a3',
      bestPvUci: ['e1c1'],
      moveNumber: 18,
      winLoss: 20,
    });
    const hit = detectEndgameTechnique(ctx);
    expect(hit).toBeNull();
  });

  it('FP2: does NOT trigger in endgame when winLoss < 12', () => {
    const endgameFen = '6k1/5ppp/8/8/8/4P3/5PPP/3R2K1 w - - 0 34';
    const ctx = buildCtx({
      fenBefore: endgameFen,
      playedUci: 'd1d7',
      bestPvUci: ['g1f1'],
      moveNumber: 34,
      winLoss: 9.5,
    });
    const hit = detectEndgameTechnique(ctx);
    expect(hit).toBeNull();
  });
});
