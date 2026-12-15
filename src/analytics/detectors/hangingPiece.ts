import type { PatternHit } from '../../contracts';
import {
  PIECE_VALUES,
  applyUciSafe,
  getAttackersOfSquare,
  oppositeChessColor,
  parseUciMove,
  simulatePvMaterialDelta,
  toChessColor,
} from '../boardUtils';
import type { KeyMomentContext } from '../types';

export function detectHangingPiece(ctx: KeyMomentContext): PatternHit | null {
  const { moment, game, phase } = ctx;
  if (moment.winLoss < 10) return null;

  const playerColor = toChessColor(moment.playerColor);
  const oppColor = oppositeChessColor(playerColor);
  const playerSign = moment.playerColor === 'white' ? 1 : -1;

  // Do not trigger if opponent already has immediate mate in 1 (FORCED_MATE handles it)
  const mateAfterForOpp =
    moment.evalAfter.mate !== null && moment.evalAfter.mate !== 0
      ? -moment.evalAfter.mate * playerSign
      : null;
  if (mateAfterForOpp === 1) {
    return null;
  }

  // Subtype A: LEFT_HANGING (after player's move, opponent captures an undefended / under-defended piece)
  const refutationPv = moment.refutationLines[0]?.pvUci ?? [];
  if (refutationPv.length > 0) {
    const firstRefUci = refutationPv[0]!;
    const appliedRef = applyUciSafe(moment.fenAfter, firstRefUci);
    if (appliedRef && appliedRef.move.captured) {
      const targetSq = appliedRef.move.to;
      const capturedType = appliedRef.move.captured;
      const capturedVal = PIECE_VALUES[capturedType];
      const attackerVal = PIECE_VALUES[appliedRef.move.piece];

      const defenders = getAttackersOfSquare(
        appliedRef.chess,
        targetSq,
        playerColor,
      );
      const isUndefended = defenders.length === 0;
      const pvGainForOpp = simulatePvMaterialDelta(
        moment.fenAfter,
        refutationPv,
        oppColor,
        4,
      );

      // Check anti-FP: did best move ALSO leave >= capturedVal hanging on the same square?
      let bestMoveAlsoSacrifices = false;
      const bestApplied = applyUciSafe(moment.fenBefore, moment.bestUci);
      if (bestApplied) {
        const pieceAtTargetInBest = bestApplied.chess.get(targetSq);
        if (pieceAtTargetInBest && pieceAtTargetInBest.color === playerColor) {
          const oppCapturesTargetInBest = bestApplied.chess
            .moves({ verbose: true })
            .some((m) => m.to === targetSq);
          const oppDefendersInBest = getAttackersOfSquare(
            bestApplied.chess,
            targetSq,
            playerColor,
          );
          if (oppCapturesTargetInBest && oppDefendersInBest.length === 0 && refutationPv.length <= 1) {
            bestMoveAlsoSacrifices = true;
          }
          // If best move's PV itself sacrifices material >= capturedVal on that square while staying better
          const bestPv = moment.bestLines[0]?.pvUci ?? [];
          if (bestPv.length >= 2 && bestPv[1]?.slice(2, 4) === targetSq) {
            bestMoveAlsoSacrifices = true;
          }
        }
      }

      if (
        !bestMoveAlsoSacrifices &&
        ((isUndefended && capturedVal >= 1 && (refutationPv.length === 1 || pvGainForOpp >= 1)) ||
          (attackerVal < capturedVal && pvGainForOpp >= 2) ||
          pvGainForOpp >= 2)
      ) {
        return {
          patternId: 'HANGING_PIECE',
          subtype: 'LEFT_HANGING',
          gameId: game.id,
          ply: moment.ply,
          moveNumber: moment.moveNumber,
          playerColor: moment.playerColor,
          phase,
          winLoss: moment.winLoss,
          detectorNote: `Pièce laissée en prise sur ${targetSq} : après ${moment.playedSan}, l'adversaire gagne du matériel via ${appliedRef.move.san} (bilan PV ${pvGainForOpp >= 0 ? `+${pvGainForOpp}` : pvGainForOpp}).`,
        };
      }
    }
  }

  // Subtype B: MISSED_FREE_PIECE (Stockfish best move captures free/profitable enemy piece)
  const bestPv = moment.bestLines[0]?.pvUci ?? [];
  if (bestPv.length > 0) {
    const bestFirst = applyUciSafe(moment.fenBefore, bestPv[0]!);
    if (bestFirst && bestFirst.move.captured) {
      // Skip if best move delivers immediate checkmate
      if (bestFirst.chess.isCheckmate()) {
        return null;
      }

      const playedApplied = applyUciSafe(moment.fenBefore, moment.playedUci);
      const playedCapVal = playedApplied?.move.captured
        ? PIECE_VALUES[playedApplied.move.captured]
        : 0;
      const bestCapVal = PIECE_VALUES[bestFirst.move.captured];
      const bestAttackerVal = PIECE_VALUES[bestFirst.move.piece];

      if (playedCapVal < bestCapVal) {
        const targetSq = bestFirst.move.to;
        const oppDefenders = getAttackersOfSquare(
          bestFirst.chess,
          targetSq,
          oppColor,
        );
        const pvGainForPlayer = simulatePvMaterialDelta(
          moment.fenBefore,
          bestPv,
          playerColor,
          4,
        );

        const isFreeCapture =
          (oppDefenders.length === 0 && (bestPv.length === 1 || pvGainForPlayer >= 1)) ||
          (bestAttackerVal < bestCapVal && pvGainForPlayer >= 2) ||
          pvGainForPlayer >= 2;

        if (isFreeCapture) {
          const parsedBest = parseUciMove(bestPv[0]!);
          return {
            patternId: 'HANGING_PIECE',
            subtype: 'MISSED_FREE_PIECE',
            gameId: game.id,
            ply: moment.ply,
            moveNumber: moment.moveNumber,
            playerColor: moment.playerColor,
            phase,
            winLoss: moment.winLoss,
            detectorNote: `Pièce adverse gratuite manquée sur ${parsedBest?.to ?? targetSq} : ${bestFirst.move.san} gagnait du matériel net (au lieu de ${moment.playedSan}).`,
          };
        }
      }
    }
  }

  return null;
}
