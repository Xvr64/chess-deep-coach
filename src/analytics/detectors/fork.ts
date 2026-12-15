import type { Color, PieceSymbol, Square } from 'chess.js';
import type { PatternHit } from '../../contracts';
import {
  PIECE_VALUES,
  applyUciSafe,
  getAttackersOfSquare,
  getPieceAttackedSquares,
  oppositeChessColor,
  simulatePvMaterialDelta,
  toChessColor,
} from '../boardUtils';
import type { KeyMomentContext } from '../types';

interface ForkAnalysis {
  forkerSan: string;
  forkerPiece: PieceSymbol;
  forkerSquare: Square;
  targets: Array<{ square: Square; type: PieceSymbol }>;
}

function analyzeMoveForFork(
  fenBeforeMove: string,
  pvUci: string[],
  movingColor: Color,
): ForkAnalysis | null {
  const firstUci = pvUci[0];
  if (!firstUci) return null;

  const applied = applyUciSafe(fenBeforeMove, firstUci);
  if (!applied) return null;

  const { chess: afterChess, move } = applied;
  const enemyColor = oppositeChessColor(movingColor);
  const attackedSquares = getPieceAttackedSquares(afterChess, move.to);

  const targets: Array<{ square: Square; type: PieceSymbol }> = [];
  for (const sq of attackedSquares) {
    const piece = afterChess.get(sq);
    if (piece && piece.color === enemyColor && piece.type !== 'p') {
      targets.push({ square: sq, type: piece.type });
    }
  }

  if (targets.length < 2) return null;

  const forkerVal = PIECE_VALUES[move.piece];
  const strictlyMoreValuableTarget = targets.some(
    (t) => PIECE_VALUES[t.type] > forkerVal,
  );
  const undefendedTarget = targets.some(
    (t) => getAttackersOfSquare(afterChess, t.square, enemyColor).length === 0,
  );

  if (!strictlyMoreValuableTarget && !undefendedTarget) {
    return null;
  }

  // Anti-false-positive: ensure the forking piece isn't simply captured for free
  const isDoubleCheck =
    afterChess.inCheck() &&
    (() => {
      const kingSq = afterChess
        .board()
        .flat()
        .find((c) => c && c.color === enemyColor && c.type === 'k')?.square;
      if (!kingSq) return false;
      return getAttackersOfSquare(afterChess, kingSq, movingColor).length >= 2;
    })();

  if (!isDoubleCheck) {
    const legalEnemyCaptures = afterChess
      .moves({ verbose: true })
      .filter((m) => m.to === move.to);

    if (legalEnemyCaptures.length > 0) {
      const minEnemyCapturerVal = Math.min(
        ...legalEnemyCaptures.map((m) => PIECE_VALUES[m.piece]),
      );
      const defenders = getAttackersOfSquare(afterChess, move.to, movingColor);
      const isUndefended = defenders.length === 0;
      const attackedByCheaperPiece = minEnemyCapturerVal < forkerVal;

      if (isUndefended || attackedByCheaperPiece) {
        // Only allow if PV over 3-4 plies proves net material gain >= 2
        if (pvUci.length < 2) return null;
        const pvNetGain = simulatePvMaterialDelta(
          fenBeforeMove,
          pvUci,
          movingColor,
          4,
        );
        if (pvNetGain < 2) {
          return null;
        }
      }
    }
  }

  return {
    forkerSan: move.san,
    forkerPiece: move.piece,
    forkerSquare: move.to,
    targets,
  };
}

export function detectFork(ctx: KeyMomentContext): PatternHit | null {
  const { moment, game, phase } = ctx;
  if (moment.winLoss < 10) return null;

  const playerColor = toChessColor(moment.playerColor);
  const oppColor = oppositeChessColor(playerColor);

  // Check missed fork by player (on bestLines[0])
  const bestPv = moment.bestLines[0]?.pvUci ?? [];
  const missedFork = analyzeMoveForFork(moment.fenBefore, bestPv, playerColor);
  if (missedFork) {
    const targetList = missedFork.targets
      .map((t) => `${t.type.toUpperCase()}${t.square}`)
      .join(' & ');
    return {
      patternId: 'FORK',
      subtype: 'MISSED_FORK',
      gameId: game.id,
      ply: moment.ply,
      moveNumber: moment.moveNumber,
      playerColor: moment.playerColor,
      phase,
      winLoss: moment.winLoss,
      detectorNote: `Fourchette manquée avec ${missedFork.forkerSan} attaquant simultanément ${targetList}.`,
    };
  }

  // Check allowed fork by opponent (on refutationLines[0])
  const refPv = moment.refutationLines[0]?.pvUci ?? [];
  const allowedFork = analyzeMoveForFork(moment.fenAfter, refPv, oppColor);
  if (allowedFork) {
    const targetList = allowedFork.targets
      .map((t) => `${t.type.toUpperCase()}${t.square}`)
      .join(' & ');
    return {
      patternId: 'FORK',
      subtype: 'ALLOWED_FORK',
      gameId: game.id,
      ply: moment.ply,
      moveNumber: moment.moveNumber,
      playerColor: moment.playerColor,
      phase,
      winLoss: moment.winLoss,
      detectorNote: `Fourchette concédée après ${moment.playedSan} : l'adversaire joue ${allowedFork.forkerSan} attaquant ${targetList}.`,
    };
  }

  return null;
}
