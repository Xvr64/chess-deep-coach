import type { PatternHit } from '../../contracts';
import type { KeyMomentContext } from '../types';

export function detectForcedMate(ctx: KeyMomentContext): PatternHit | null {
  const { moment, game, phase } = ctx;
  const playerSign = moment.playerColor === 'white' ? 1 : -1;

  const mateBeforeForPlayer =
    moment.evalBefore.mate !== null && moment.evalBefore.mate !== 0
      ? moment.evalBefore.mate * playerSign
      : null;

  const mateAfterForPlayer =
    moment.evalAfter.mate !== null && moment.evalAfter.mate !== 0
      ? moment.evalAfter.mate * playerSign
      : null;

  // Subtype A: MISSED_MATE (had forced mate in <= 5, lost it)
  if (
    mateBeforeForPlayer !== null &&
    mateBeforeForPlayer >= 1 &&
    mateBeforeForPlayer <= 5 &&
    (mateAfterForPlayer === null || mateAfterForPlayer <= 0)
  ) {
    return {
      patternId: 'FORCED_MATE',
      subtype: 'MISSED_MATE',
      gameId: game.id,
      ply: moment.ply,
      moveNumber: moment.moveNumber,
      playerColor: moment.playerColor,
      phase,
      winLoss: moment.winLoss,
      detectorNote: `Mat forcé en ${mateBeforeForPlayer} manqué : ${moment.bestSan} matait, mais ${moment.playedSan} laisse échapper le mat.`,
    };
  }

  // Subtype B: ALLOWED_MATE (didn't have mate against player, now opponent has mate in <= 5)
  const oppHadMateBefore =
    mateBeforeForPlayer !== null &&
    mateBeforeForPlayer < 0 &&
    Math.abs(mateBeforeForPlayer) <= 5;
  const oppHasMateAfter =
    mateAfterForPlayer !== null &&
    mateAfterForPlayer < 0 &&
    Math.abs(mateAfterForPlayer) <= 5;

  if (!oppHadMateBefore && oppHasMateAfter && mateAfterForPlayer !== null) {
    const mateIn = Math.abs(mateAfterForPlayer);
    return {
      patternId: 'FORCED_MATE',
      subtype: 'ALLOWED_MATE',
      gameId: game.id,
      ply: moment.ply,
      moveNumber: moment.moveNumber,
      playerColor: moment.playerColor,
      phase,
      winLoss: moment.winLoss,
      detectorNote: `Mat forcé en ${mateIn} concédé après ${moment.playedSan} (au lieu de ${moment.bestSan}).`,
    };
  }

  return null;
}
