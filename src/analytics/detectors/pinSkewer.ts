import { Chess, type Color, type PieceSymbol, type Square } from 'chess.js';
import type { PatternHit } from '../../contracts';
import {
  DIAGONAL_DIRS,
  ORTHOGONAL_DIRS,
  PIECE_VALUES,
  applyUciSafe,
  coordsToSquare,
  getAttackersOfSquare,
  oppositeChessColor,
  simulatePvMaterialDelta,
  squareToCoords,
  toChessColor,
} from '../boardUtils';
import type { KeyMomentContext } from '../types';

interface PinSkewerHit {
  kind: 'PIN' | 'SKEWER';
  san: string;
  pieceA: { square: Square; type: PieceSymbol };
  pieceB: { square: Square; type: PieceSymbol };
}

function findPinOrSkewerRays(
  chess: Chess,
  fromSq: Square,
  pieceType: PieceSymbol,
  movingColor: Color,
): Array<{ kind: 'PIN' | 'SKEWER'; pieceA: { square: Square; type: PieceSymbol }; pieceB: { square: Square; type: PieceSymbol } }> {
  if (pieceType !== 'b' && pieceType !== 'r' && pieceType !== 'q') {
    return [];
  }
  const coords = squareToCoords(fromSq);
  if (!coords) return [];

  const enemyColor = oppositeChessColor(movingColor);
  const dirs =
    pieceType === 'b'
      ? DIAGONAL_DIRS
      : pieceType === 'r'
        ? ORTHOGONAL_DIRS
        : [...ORTHOGONAL_DIRS, ...DIAGONAL_DIRS];

  const results: Array<{
    kind: 'PIN' | 'SKEWER';
    pieceA: { square: Square; type: PieceSymbol };
    pieceB: { square: Square; type: PieceSymbol };
  }> = [];

  for (const [df, dr] of dirs) {
    let f = coords.file + df;
    let r = coords.rank + dr;
    let firstPiece: { square: Square; type: PieceSymbol; color: Color } | null = null;
    let secondPiece: { square: Square; type: PieceSymbol; color: Color } | null = null;

    while (f >= 0 && f <= 7 && r >= 0 && r <= 7) {
      const sq = coordsToSquare(f, r)!;
      const p = chess.get(sq);
      if (p) {
        if (!firstPiece) {
          firstPiece = { square: sq, type: p.type, color: p.color };
        } else {
          secondPiece = { square: sq, type: p.type, color: p.color };
          break;
        }
      }
      f += df;
      r += dr;
    }

    if (!firstPiece || !secondPiece) continue;
    if (firstPiece.color !== enemyColor || secondPiece.color !== enemyColor) continue;

    const valA = PIECE_VALUES[firstPiece.type];
    const valB = PIECE_VALUES[secondPiece.type];

    // Pin: A is less valuable than B (or B is King)
    if (secondPiece.type === 'k' || valB > valA) {
      results.push({
        kind: 'PIN',
        pieceA: { square: firstPiece.square, type: firstPiece.type },
        pieceB: { square: secondPiece.square, type: secondPiece.type },
      });
    } else if (firstPiece.type === 'k' || (valA > valB && valB >= 3)) {
      // Skewer: A is King or strictly more valuable than B (with B >= minor piece)
      results.push({
        kind: 'SKEWER',
        pieceA: { square: firstPiece.square, type: firstPiece.type },
        pieceB: { square: secondPiece.square, type: secondPiece.type },
      });
    }
  }

  return results;
}

function analyzeMoveForPinOrSkewer(
  fenBeforeMove: string,
  pvUci: string[],
  movingColor: Color,
): PinSkewerHit | null {
  const firstUci = pvUci[0];
  if (!firstUci) return null;

  const applied = applyUciSafe(fenBeforeMove, firstUci);
  if (!applied) return null;

  const { chess: afterChess, move } = applied;
  if (move.piece !== 'b' && move.piece !== 'r' && move.piece !== 'q') {
    return null;
  }

  const hits = findPinOrSkewerRays(afterChess, move.to, move.piece, movingColor);
  if (hits.length === 0) return null;

  // Exclude rays that already pinned/skewered the exact same two pieces from move.from
  const beforeChess = new Chess(fenBeforeMove);
  const existingHits = findPinOrSkewerRays(
    beforeChess,
    move.from,
    move.piece,
    movingColor,
  );
  const novelHits = hits.filter(
    (h) =>
      !existingHits.some(
        (eh) =>
          eh.kind === h.kind &&
          eh.pieceA.square === h.pieceA.square &&
          eh.pieceB.square === h.pieceB.square,
      ),
  );
  const chosen = novelHits[0];
  if (!chosen) return null;

  // Anti-false-positive: slider must not suicide on an unprotected square without PV compensation
  const legalEnemyCaptures = afterChess
    .moves({ verbose: true })
    .filter((m) => m.to === move.to);

  if (legalEnemyCaptures.length > 0) {
    const sliderVal = PIECE_VALUES[move.piece];
    const minEnemyCapturerVal = Math.min(
      ...legalEnemyCaptures.map((m) => PIECE_VALUES[m.piece]),
    );
    const defenders = getAttackersOfSquare(afterChess, move.to, movingColor);
    const isUndefended = defenders.length === 0;
    const attackedByCheaper = minEnemyCapturerVal < sliderVal;

    if (isUndefended || attackedByCheaper) {
      if (pvUci.length < 2) return null;
      const pvGain = simulatePvMaterialDelta(fenBeforeMove, pvUci, movingColor, 4);
      if (pvGain < 1) {
        return null;
      }
    }
  }

  return {
    kind: chosen.kind,
    san: move.san,
    pieceA: chosen.pieceA,
    pieceB: chosen.pieceB,
  };
}

export function detectPinOrSkewer(ctx: KeyMomentContext): PatternHit | null {
  const { moment, game, phase } = ctx;
  if (moment.winLoss < 10) return null;

  const playerColor = toChessColor(moment.playerColor);
  const oppColor = oppositeChessColor(playerColor);

  const bestPv = moment.bestLines[0]?.pvUci ?? [];
  const missed = analyzeMoveForPinOrSkewer(moment.fenBefore, bestPv, playerColor);
  if (missed) {
    const isPin = missed.kind === 'PIN';
    return {
      patternId: 'PIN_OR_SKEWER',
      subtype: isPin ? 'MISSED_PIN' : 'MISSED_SKEWER',
      gameId: game.id,
      ply: moment.ply,
      moveNumber: moment.moveNumber,
      playerColor: moment.playerColor,
      phase,
      winLoss: moment.winLoss,
      detectorNote: isPin
        ? `Clouage manqué via ${missed.san} (${missed.pieceA.type.toUpperCase()}${missed.pieceA.square} cloué sur ${missed.pieceB.type.toUpperCase()}${missed.pieceB.square}).`
        : `Enfilade manquée via ${missed.san} (${missed.pieceA.type.toUpperCase()}${missed.pieceA.square} devant ${missed.pieceB.type.toUpperCase()}${missed.pieceB.square}).`,
    };
  }

  const refPv = moment.refutationLines[0]?.pvUci ?? [];
  const allowed = analyzeMoveForPinOrSkewer(moment.fenAfter, refPv, oppColor);
  if (allowed) {
    const isPin = allowed.kind === 'PIN';
    return {
      patternId: 'PIN_OR_SKEWER',
      subtype: isPin ? 'ALLOWED_PIN' : 'ALLOWED_SKEWER',
      gameId: game.id,
      ply: moment.ply,
      moveNumber: moment.moveNumber,
      playerColor: moment.playerColor,
      phase,
      winLoss: moment.winLoss,
      detectorNote: isPin
        ? `Clouage subi après ${moment.playedSan} : l'adversaire joue ${allowed.san} (${allowed.pieceA.type.toUpperCase()}${allowed.pieceA.square} cloué sur ${allowed.pieceB.type.toUpperCase()}${allowed.pieceB.square}).`
        : `Enfilade subie après ${moment.playedSan} : l'adversaire joue ${allowed.san} (${allowed.pieceA.type.toUpperCase()}${allowed.pieceA.square} devant ${allowed.pieceB.type.toUpperCase()}${allowed.pieceB.square}).`,
    };
  }

  return null;
}
