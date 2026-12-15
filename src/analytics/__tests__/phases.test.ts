import { describe, expect, it } from 'vitest';
import { detectPhase, getMaterialSummary } from '../phases';

describe('phase detection & material summary', () => {
  it('detects opening up to move 12 when material is full', () => {
    const startFen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
    expect(detectPhase(startFen, 1)).toBe('opening');
    expect(detectPhase(startFen, 12)).toBe('opening');
  });

  it('detects middlegame after move 12 with queens and heavy material', () => {
    const midFen = 'r2q1rk1/pp2ppbp/2np1np1/8/3NP3/2N1BP2/PPPQ2PP/R3KB1R w KQ - 2 13';
    const mat = getMaterialSummary(midFen);
    expect(mat.whiteHasQueen).toBe(true);
    expect(mat.blackHasQueen).toBe(true);
    expect(mat.white).toBeGreaterThan(16);
    expect(detectPhase(midFen, 13)).toBe('middlegame');
  });

  it('detects endgame when each side has <= 13 non-pawn non-king material', () => {
    // Rook + Bishop vs Rook + Knight (8 vs 8)
    const rookMinorEndgame = '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 30';
    expect(detectPhase(rookMinorEndgame, 30)).toBe('endgame');
    // Even if early move number, <= 13 material is endgame
    expect(detectPhase(rookMinorEndgame, 10)).toBe('endgame');
  });

  it('detects queenless endgame when both sides have <= 16 material', () => {
    // 2 Rooks + 2 Minors = 16 each, no queens
    const queenless16 = 'r4rk1/pp3ppp/2n1b3/8/8/2N1B3/PP3PPP/R4RK1 w - - 0 18';
    const mat = getMaterialSummary(queenless16);
    expect(mat.whiteHasQueen).toBe(false);
    expect(mat.blackHasQueen).toBe(false);
    expect(mat.white).toBe(16);
    expect(mat.black).toBe(16);
    expect(detectPhase(queenless16, 18)).toBe('endgame');
  });
});
