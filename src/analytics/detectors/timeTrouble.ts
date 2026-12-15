import { Chess } from 'chess.js';
import type { PatternHit, TimeClass } from '../../contracts';
import { applyUciSafe } from '../boardUtils';
import type { KeyMomentContext } from '../types';

const TIME_TROUBLE_FLOOR_SEC: Record<TimeClass, number> = {
  bullet: 20,
  blitz: 35,
  rapid: 90,
  classical: 120,
};

export function getZeitnotThresholdSec(
  timeClass: TimeClass,
  initialTimeSec: number,
): number {
  if (initialTimeSec <= 0) return 0;
  const floor = TIME_TROUBLE_FLOOR_SEC[timeClass];
  return Math.min(initialTimeSec * 0.5, Math.max(initialTimeSec * 0.15, floor));
}

function isObviousRecapture(
  ctx: KeyMomentContext,
): boolean {
  const { previousMove, moment } = ctx;
  if (!previousMove) return false;

  const prevApplied = applyUciSafe(previousMove.fenBefore, previousMove.uci);
  const currApplied = applyUciSafe(moment.fenBefore, moment.playedUci);
  if (!prevApplied || !currApplied) return false;

  if (!prevApplied.move.captured || !currApplied.move.captured) return false;
  if (prevApplied.move.to !== currApplied.move.to) return false;

  const chess = new Chess(moment.fenBefore);
  const recaptures = chess
    .moves({ verbose: true })
    .filter((m) => m.captured && m.to === currApplied.move.to);

  return recaptures.length <= 2;
}

export function detectTimeManagement(ctx: KeyMomentContext): PatternHit | null {
  const { moment, game, phase } = ctx;
  const { clockRemainingSec, timeSpentSec } = moment;
  if (clockRemainingSec === null || game.initialTimeSec <= 0) {
    return null;
  }

  // Subtype A: TIME_TROUBLE_BLUNDER
  const zeitnotThreshold = getZeitnotThresholdSec(
    game.timeClass,
    game.initialTimeSec,
  );
  if (moment.winLoss >= 15 && clockRemainingSec < zeitnotThreshold) {
    return {
      patternId: 'TIME_MANAGEMENT',
      subtype: 'TIME_TROUBLE_BLUNDER',
      gameId: game.id,
      ply: moment.ply,
      moveNumber: moment.moveNumber,
      playerColor: moment.playerColor,
      phase,
      winLoss: moment.winLoss,
      detectorNote: `Gaffe en zeitnot (${clockRemainingSec.toFixed(1)}s restantes < seuil ${zeitnotThreshold.toFixed(0)}s) : ${moment.playedSan} perd ${moment.winLoss.toFixed(1)}%.`,
    };
  }

  // Subtype B: IMPULSIVE_BLUNDER
  const eligibleForImpulsive =
    game.timeClass === 'rapid' ||
    game.timeClass === 'classical' ||
    (game.timeClass === 'blitz' && game.initialTimeSec >= 180);

  if (
    eligibleForImpulsive &&
    moment.winLoss >= 18 &&
    moment.moveNumber > 5 &&
    timeSpentSec !== null &&
    timeSpentSec < 3 &&
    clockRemainingSec > game.initialTimeSec * 0.4 &&
    !isObviousRecapture(ctx)
  ) {
    return {
      patternId: 'TIME_MANAGEMENT',
      subtype: 'IMPULSIVE_BLUNDER',
      gameId: game.id,
      ply: moment.ply,
      moveNumber: moment.moveNumber,
      playerColor: moment.playerColor,
      phase,
      winLoss: moment.winLoss,
      detectorNote: `Gaffe impulsive jouée en ${timeSpentSec.toFixed(1)}s avec ${clockRemainingSec.toFixed(0)}s restantes à la pendule : ${moment.playedSan} perd ${moment.winLoss.toFixed(1)}%.`,
    };
  }

  return null;
}
