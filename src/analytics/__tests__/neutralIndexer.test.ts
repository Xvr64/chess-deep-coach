import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import type { GameResult, NormalizedGame, NormalizedMove, PlayerColor } from '../../contracts';
import { classifyEndgameTypeFromFen, indexGamesNeutrally } from '../neutralIndexer';

function buildGameFromSan(opts: {
  id: string;
  playedAt: string;
  playerColor: PlayerColor;
  result: GameResult;
  sanMoves: string[];
  eco?: string;
  openingName?: string;
  termination?: string;
  playerRating?: number;
  opponentRating?: number;
  lowClockAtEnd?: boolean;
}): NormalizedGame {
  const chess = new Chess();
  const moves: NormalizedMove[] = [];
  for (let i = 0; i < opts.sanMoves.length; i++) {
    const san = opts.sanMoves[i]!;
    const before = chess.fen();
    const m = chess.move(san);
    if (!m) throw new Error(`Illegal SAN ${san} in test game ${opts.id}`);
    const after = chess.fen();
    const color: PlayerColor = m.color === 'w' ? 'white' : 'black';
    const isLast = i >= opts.sanMoves.length - 2;
    moves.push({
      ply: i + 1,
      moveNumber: Math.floor(i / 2) + 1,
      color,
      san: m.san,
      uci: `${m.from}${m.to}${m.promotion ?? ''}`,
      fenBefore: before,
      fenAfter: after,
      clockRemainingSec:
        opts.lowClockAtEnd && isLast && color === opts.playerColor ? 15 : 150,
      timeSpentSec: 5,
      precomputedEvalAfter: null,
    });
  }

  return {
    id: opts.id,
    platform: 'lichess',
    url: `https://lichess.org/${opts.id}`,
    playedAt: opts.playedAt,
    timeClass: 'blitz',
    initialTimeSec: 180,
    incrementSec: 0,
    playerColor: opts.playerColor,
    playerRating: opts.playerRating ?? 1600,
    opponentRating: opts.opponentRating ?? 1600,
    opponentUsername: 'Opp',
    result: opts.result,
    termination: opts.termination ?? 'resign',
    eco: opts.eco ?? 'D00',
    openingName: opts.openingName ?? 'Queen Pawn Game',
    pgn: '',
    moves,
    hasPrecomputedEvals: false,
  };
}

describe('neutralIndexer', () => {
  it('classifies endgame material taxonomy from FEN accurately', () => {
    // Pawn-only endgame
    expect(classifyEndgameTypeFromFen('6k1/5ppp/8/8/8/8/5PPP/6K1 w - - 0 40')).toBe('pawn_only');
    // Rook endgame
    expect(classifyEndgameTypeFromFen('4r1k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 35')).toBe('rook_endgame');
    // Opposite-color bishops (c1 dark square vs c8 light square? Wait: c1 is (0+2)=2 even=dark; c8 is (7+2)=9 odd=light -> opposite!)
    expect(classifyEndgameTypeFromFen('2b3k1/5ppp/8/8/8/8/5PPP/2B3K1 w - - 0 35')).toBe('opposite_color_bishops');
    // Same-color bishops (c1 dark vs f8 dark: f8 is (7+5)=12 even=dark -> same!)
    expect(classifyEndgameTypeFromFen('5bk1/5ppp/8/8/8/8/5PPP/2B3K1 w - - 0 35')).toBe('same_color_bishops');
    // Bishop vs Knight
    expect(classifyEndgameTypeFromFen('6k1/5ppp/5n2/8/8/8/5PPP/2B3K1 w - - 0 35')).toBe('bishop_vs_knight');
    // Middlegame -> none
    expect(classifyEndgameTypeFromFen('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1')).toBe('none');
  });

  it('groups White/Black repertoires, recurring FENs, opposite castling, and session tilt (<20 min)', () => {
    // 3 Black games vs 1.d4 reaching exact same move-4 position via transposition (1.d4 Nf6 2.c4 e6 3.Nc3 d5 4.Nf3 Be7 vs 1.c4 e6 2.Nc3 d5 3.d4 Nf6 4.Nf3 Be7)
    const d4Line = ['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'd5', 'Nf3', 'Be7', 'Bf4', 'O-O', 'e3', 'c6'];
    const c4Transposition = ['c4', 'e6', 'Nc3', 'd5', 'd4', 'Nf6', 'Nf3', 'Be7', 'Bf4', 'O-O', 'e3', 'c6'];
    // White game with opposite-side castling
    const whiteOpposite = ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6', 'Be3', 'e6', 'Qd2', 'Be7', 'O-O-O', 'O-O'];

    const games: NormalizedGame[] = [
      buildGameFromSan({
        id: 'g1',
        playedAt: '2026-12-01T10:00:00Z',
        playerColor: 'black',
        result: 'loss',
        sanMoves: d4Line,
        eco: 'D37',
        openingName: 'Queen Gambit Declined',
        lowClockAtEnd: true,
      }),
      // Played 5 minutes later -> same session, afterLoss!
      buildGameFromSan({
        id: 'g2',
        playedAt: '2026-12-01T10:05:00Z',
        playerColor: 'black',
        result: 'loss',
        sanMoves: d4Line,
        eco: 'D37',
        openingName: 'Queen Gambit Declined',
      }),
      // Played 5 minutes later -> same session, consecutiveLossesBefore = 2!
      buildGameFromSan({
        id: 'g3',
        playedAt: '2026-12-01T10:10:00Z',
        playerColor: 'black',
        result: 'win',
        sanMoves: c4Transposition,
        eco: 'D37',
        openingName: 'Queen Gambit Declined',
      }),
      // Played 2 hours later -> new session (fresh)
      buildGameFromSan({
        id: 'g4',
        playedAt: '2026-12-01T12:30:00Z',
        playerColor: 'white',
        result: 'win',
        sanMoves: whiteOpposite,
        eco: 'B90',
        openingName: 'Sicilian Najdorf',
      }),
    ];

    const { records, macroIndex } = indexGamesNeutrally(games, {
      username: 'TestPlayer',
      platform: 'lichess',
      timeClass: 'blitz',
      scope: 'last_100',
    });

    expect(records).toHaveLength(4);
    const recG3 = records.find((r) => r.gameId === 'g3')!;
    expect(recG3.sessionIndex).toBe(3);
    expect(recG3.previousGameResult).toBe('loss');
    expect(recG3.consecutiveLossesBefore).toBe(2);

    const recG4 = records.find((r) => r.gameId === 'g4')!;
    expect(recG4.sessionIndex).toBe(1);
    expect(recG4.castlingType).toBe('opposite_side');

    // Black repertoire has vs 1.d4 and vs 1.c4
    const vsD4 = macroIndex.repertoire.black.find((b) => b.opponentFirstMove === 'd4');
    expect(vsD4?.stats.games).toBe(2);
    expect(vsD4?.stats.scorePct).toBe(0);

    // Transposition after move 4 (4.Nf3 Be7) appears across g1, g2, g3 => >= 3 games!
    expect(macroIndex.repertoire.recurringEarlyPositions.length).toBeGreaterThan(0);
    expect(macroIndex.repertoire.recurringEarlyPositions[0]!.stats.games).toBeGreaterThanOrEqual(3);

    // Statistical significance flag: 4 total games < 8 => false
    expect(macroIndex.playerMeta.overall.statisticallyMeaningful).toBe(false);
    expect(macroIndex.psychologyAndContext.afterLosingStreak2Plus.games).toBe(1);
  });
});
