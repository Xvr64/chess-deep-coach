import { Chess, type Color, type Move, type PieceSymbol, type Square } from 'chess.js';
import type { PlayerColor } from '../contracts';

export const PIECE_VALUES: Record<PieceSymbol, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 100,
};

export const NON_KING_PIECE_VALUES: Record<PieceSymbol, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

const FILES = 'abcdefgh';

export function parseUciMove(uci: string): {
  from: Square;
  to: Square;
  promotion?: PieceSymbol;
} | null {
  if (uci.length < 4) return null;
  const from = uci.slice(0, 2) as Square;
  const to = uci.slice(2, 4) as Square;
  const promo = uci.length > 4 ? (uci[4] as PieceSymbol) : undefined;
  return { from, to, promotion: promo };
}

export function squareToCoords(sq: string): { file: number; rank: number } | null {
  if (sq.length < 2) return null;
  const file = FILES.indexOf(sq[0]!);
  const rank = Number(sq[1]) - 1;
  if (file < 0 || file > 7 || !Number.isInteger(rank) || rank < 0 || rank > 7) {
    return null;
  }
  return { file, rank };
}

export function coordsToSquare(file: number, rank: number): Square | null {
  if (file < 0 || file > 7 || rank < 0 || rank > 7) return null;
  return `${FILES[file]}${rank + 1}` as Square;
}

export function centerFileDistance(sq: string): number {
  const coords = squareToCoords(sq);
  if (!coords) return 3;
  return Math.min(Math.abs(coords.file - 3), Math.abs(coords.file - 4));
}

export function normalizePositionFen(fen: string): string {
  return fen.trim().split(/\s+/).slice(0, 4).join(' ');
}

export function toChessColor(c: PlayerColor): Color {
  return c === 'white' ? 'w' : 'b';
}

export function oppositeChessColor(c: Color): Color {
  return c === 'w' ? 'b' : 'w';
}

export function applyUciSafe(
  fen: string,
  uci: string,
): { chess: Chess; move: Move } | null {
  const parsed = parseUciMove(uci);
  if (!parsed) return null;
  try {
    const chess = new Chess(fen);
    const move = chess.move(parsed);
    if (!move) return null;
    return { chess, move };
  } catch {
    return null;
  }
}

export function getBoardMaterialTotal(chess: Chess, color: Color): number {
  let total = 0;
  const board = chess.board();
  for (const row of board) {
    for (const cell of row) {
      if (cell && cell.color === color) {
        total += NON_KING_PIECE_VALUES[cell.type];
      }
    }
  }
  return total;
}

/**
 * Simulates up to `maxPlies` moves from `pvUci` starting at `fen` and returns
 * the net material delta for `perspectiveColor` (positive = gained material).
 */
export function simulatePvMaterialDelta(
  fen: string,
  pvUci: string[],
  perspectiveColor: Color,
  maxPlies = 4,
): number {
  const chess = new Chess(fen);
  const startSelf = getBoardMaterialTotal(chess, perspectiveColor);
  const startOpp = getBoardMaterialTotal(chess, oppositeChessColor(perspectiveColor));
  const startDiff = startSelf - startOpp;

  for (const uci of pvUci.slice(0, maxPlies)) {
    const parsed = parseUciMove(uci);
    if (!parsed) break;
    try {
      const moved = chess.move(parsed);
      if (!moved) break;
    } catch {
      break;
    }
  }

  const endSelf = getBoardMaterialTotal(chess, perspectiveColor);
  const endOpp = getBoardMaterialTotal(chess, oppositeChessColor(perspectiveColor));
  const endDiff = endSelf - endOpp;
  return endDiff - startDiff;
}

const KNIGHT_DELTAS: Array<[number, number]> = [
  [1, 2],
  [2, 1],
  [2, -1],
  [1, -2],
  [-1, -2],
  [-2, -1],
  [-2, 1],
  [-1, 2],
];

const KING_DELTAS: Array<[number, number]> = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
];

export const ORTHOGONAL_DIRS: Array<[number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

export const DIAGONAL_DIRS: Array<[number, number]> = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

/**
 * Returns all squares pseudo-geometrically attacked by the piece currently on `fromSq`.
 * Does not check whether the moving side's king would be left in check.
 */
export function getPieceAttackedSquares(chess: Chess, fromSq: Square): Square[] {
  const piece = chess.get(fromSq);
  if (!piece) return [];
  const coords = squareToCoords(fromSq);
  if (!coords) return [];

  const attacked: Square[] = [];

  if (piece.type === 'p') {
    const rankDir = piece.color === 'w' ? 1 : -1;
    for (const df of [-1, 1]) {
      const sq = coordsToSquare(coords.file + df, coords.rank + rankDir);
      if (sq) attacked.push(sq);
    }
    return attacked;
  }

  if (piece.type === 'n') {
    for (const [df, dr] of KNIGHT_DELTAS) {
      const sq = coordsToSquare(coords.file + df, coords.rank + dr);
      if (sq) attacked.push(sq);
    }
    return attacked;
  }

  if (piece.type === 'k') {
    for (const [df, dr] of KING_DELTAS) {
      const sq = coordsToSquare(coords.file + df, coords.rank + dr);
      if (sq) attacked.push(sq);
    }
    return attacked;
  }

  const dirs =
    piece.type === 'b'
      ? DIAGONAL_DIRS
      : piece.type === 'r'
        ? ORTHOGONAL_DIRS
        : [...ORTHOGONAL_DIRS, ...DIAGONAL_DIRS];

  for (const [df, dr] of dirs) {
    let f = coords.file + df;
    let r = coords.rank + dr;
    while (f >= 0 && f <= 7 && r >= 0 && r <= 7) {
      const sq = coordsToSquare(f, r)!;
      attacked.push(sq);
      if (chess.get(sq)) {
        break;
      }
      f += df;
      r += dr;
    }
  }

  return attacked;
}

/**
 * Returns all pieces of `attackerColor` that attack `targetSq` on `chess`.
 */
export function getAttackersOfSquare(
  chess: Chess,
  targetSq: Square,
  attackerColor: Color,
): Array<{ square: Square; type: PieceSymbol }> {
  const attackers: Array<{ square: Square; type: PieceSymbol }> = [];
  const board = chess.board();

  for (let rIdx = 0; rIdx < 8; rIdx++) {
    for (let fIdx = 0; fIdx < 8; fIdx++) {
      const cell = board[rIdx]?.[fIdx];
      if (!cell || cell.color !== attackerColor) continue;
      const sq = cell.square;
      const squares = getPieceAttackedSquares(chess, sq);
      if (squares.includes(targetSq)) {
        attackers.push({ square: sq, type: cell.type });
      }
    }
  }
  return attackers;
}

export function isCentralFileOpenOrSemiOpen(
  fen: string,
  playerColor: PlayerColor,
): boolean {
  const chess = new Chess(fen);
  const color = toChessColor(playerColor);
  for (const fileChar of ['d', 'e'] as const) {
    let hasOwnPawn = false;
    for (let rank = 2; rank <= 7; rank++) {
      const sq = `${fileChar}${rank}` as Square;
      const piece = chess.get(sq);
      if (piece && piece.type === 'p' && piece.color === color) {
        hasOwnPawn = true;
        break;
      }
    }
    if (!hasOwnPawn) return true;
  }
  return false;
}

export function getDisplayPositionForExample(
  fenBefore: string,
  fenAfter: string,
  bestUci: string,
  view: 'before' | 'played' | 'best',
): string {
  if (view === 'before') return fenBefore;
  if (view === 'played') return fenAfter;
  const applied = applyUciSafe(fenBefore, bestUci);
  return applied ? applied.chess.fen() : fenBefore;
}
