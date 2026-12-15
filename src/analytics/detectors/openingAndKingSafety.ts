import { Chess, type Square } from 'chess.js';
import type { PatternHit } from '../../contracts';
import {
  isCentralFileOpenOrSemiOpen,
  normalizePositionFen,
  toChessColor,
} from '../boardUtils';
import type { KeyMomentContext } from '../types';

function findKingSquare(chess: Chess, color: 'w' | 'b'): Square | null {
  for (const row of chess.board()) {
    for (const cell of row) {
      if (cell && cell.color === color && cell.type === 'k') {
        return cell.square;
      }
    }
  }
  return null;
}

export function detectOpeningAndKingSafety(
  ctx: KeyMomentContext,
): PatternHit | null {
  const { moment, game, phase } = ctx;
  if (moment.winLoss < 10) return null;

  const playerColor = toChessColor(moment.playerColor);
  const homeRank = playerColor === 'w' ? '1' : '8';
  const centralKingSquares = new Set<string>([
    `d${homeRank}`,
    `e${homeRank}`,
    `f${homeRank}`,
  ]);

  // Subtype B: DELAYED_CASTLING_EXPOSED_KING (moves 8..16)
  if (moment.moveNumber >= 8 && moment.moveNumber <= 16) {
    const chessAfter = new Chess(moment.fenAfter);
    const kingSq = findKingSquare(chessAfter, playerColor);
    const kingInCenter = kingSq !== null && centralKingSquares.has(kingSq);

    if (kingInCenter) {
      const centralOpen = isCentralFileOpenOrSemiOpen(
        moment.fenAfter,
        moment.playerColor,
      );
      const refSan = moment.refutationLines[0]?.pvSan ?? [];
      const refGivesCheck =
        (refSan[0]?.includes('+') || refSan[0]?.includes('#')) ||
        (refSan[1]?.includes('+') || refSan[1]?.includes('#')) ||
        chessAfter.inCheck();

      const bestIsCastling =
        moment.bestSan === 'O-O' || moment.bestSan === 'O-O-O';
      const castlingInTop2 = moment.bestLines
        .slice(0, 2)
        .some((l) => l.pvSan[0] === 'O-O' || l.pvSan[0] === 'O-O-O');
      const bestIsKingSafetyMove =
        bestIsCastling ||
        (castlingInTop2 &&
          (moment.bestUci.endsWith(`g${homeRank}`) ||
            moment.bestUci.endsWith(`c${homeRank}`)));

      if ((centralOpen || refGivesCheck) && bestIsKingSafetyMove) {
        return {
          patternId: 'OPENING_AND_KING_SAFETY',
          subtype: 'DELAYED_CASTLING_EXPOSED_KING',
          gameId: game.id,
          ply: moment.ply,
          moveNumber: moment.moveNumber,
          playerColor: moment.playerColor,
          phase,
          winLoss: moment.winLoss,
          eco: game.eco,
          openingName: game.openingName,
          normalizedFen: normalizePositionFen(moment.fenBefore),
          detectorNote: `Roque retardé avec roi exposé en ${kingSq} au coup ${moment.moveNumber} : ${moment.bestSan} s'imposait au lieu de ${moment.playedSan}.`,
        };
      }
    }
  }

  // Subtype A: OPENING_MISTAKE (moves 1..12)
  if (moment.moveNumber <= 12) {
    return {
      patternId: 'OPENING_AND_KING_SAFETY',
      subtype: 'OPENING_MISTAKE',
      gameId: game.id,
      ply: moment.ply,
      moveNumber: moment.moveNumber,
      playerColor: moment.playerColor,
      phase,
      winLoss: moment.winLoss,
      eco: game.eco,
      openingName: game.openingName,
      normalizedFen: normalizePositionFen(moment.fenBefore),
      detectorNote: `Erreur d'ouverture au coup ${moment.moveNumber} (${game.eco ?? 'ECO ?'} ${game.openingName ?? ''}) : ${moment.playedSan} perd ${moment.winLoss.toFixed(1)}% vs ${moment.bestSan}.`,
    };
  }

  return null;
}
