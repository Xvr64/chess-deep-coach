import { Chess } from 'chess.js';
import type { GamePhase } from '../contracts';
import { NON_KING_PIECE_VALUES } from './boardUtils';

export interface MaterialSummary {
  white: number;
  black: number;
  whiteHasQueen: boolean;
  blackHasQueen: boolean;
}

export function getMaterialSummary(fen: string): MaterialSummary {
  const chess = new Chess(fen);
  let white = 0;
  let black = 0;
  let whiteHasQueen = false;
  let blackHasQueen = false;

  for (const row of chess.board()) {
    for (const cell of row) {
      if (!cell || cell.type === 'p' || cell.type === 'k') continue;
      const val = NON_KING_PIECE_VALUES[cell.type];
      if (cell.color === 'w') {
        white += val;
        if (cell.type === 'q') whiteHasQueen = true;
      } else {
        black += val;
        if (cell.type === 'q') blackHasQueen = true;
      }
    }
  }

  return { white, black, whiteHasQueen, blackHasQueen };
}

/**
 * Endgame threshold: each side has <= 13 non-pawn, non-king material,
 * OR queens are off the board and each side has <= 16 non-pawn, non-king material.
 */
export function detectPhase(fen: string, moveNumber: number): GamePhase {
  const mat = getMaterialSummary(fen);
  const isEndgame =
    (mat.white <= 13 && mat.black <= 13) ||
    (!mat.whiteHasQueen && !mat.blackHasQueen && mat.white <= 16 && mat.black <= 16);

  if (isEndgame) {
    return 'endgame';
  }
  if (moveNumber <= 12) {
    return 'opening';
  }
  return 'middlegame';
}
