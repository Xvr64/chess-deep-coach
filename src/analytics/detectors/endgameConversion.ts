import type { AnalyzedGame, KeyMoment, PatternHit } from '../../contracts';
import { detectPhase } from '../phases';
import type { KeyMomentContext } from '../types';

export function detectEndgameTechnique(ctx: KeyMomentContext): PatternHit | null {
  const { moment, game, phase } = ctx;
  if (phase !== 'endgame') return null;
  if (moment.winLoss < 12) return null;

  return {
    patternId: 'ENDGAME_AND_CONVERSION',
    subtype: 'ENDGAME_TECHNIQUE_ERROR',
    gameId: game.id,
    ply: moment.ply,
    moveNumber: moment.moveNumber,
    playerColor: moment.playerColor,
    phase: 'endgame',
    winLoss: moment.winLoss,
    detectorNote: `Faute technique en finale au coup ${moment.moveNumber} : ${moment.playedSan} coûte ${moment.winLoss.toFixed(1)}% de gain (meilleur : ${moment.bestSan}).`,
  };
}

/**
 * Game-level detector: player reached >= 88% win probability during the game
 * but ended up drawing or losing. Returns the pivot key moment hit if found.
 */
export function detectBlownWinningPosition(
  game: AnalyzedGame,
): { hit: PatternHit; pivotMoment: KeyMoment | null } | null {
  if (game.peakPlayerWinChance < 88 || game.result === 'win') {
    return null;
  }

  // Locate first ply where player reached >= 88%
  let peakPly = 1;
  for (const m of game.analyzedMoves) {
    if (m.color === game.playerColor && (m.playerWinBefore >= 88 || m.playerWinAfter >= 88)) {
      peakPly = m.ply;
      break;
    }
  }

  // Prefer the largest KeyMoment from peakPly onward
  const candidateMoments = game.keyMoments.filter((km) => km.ply >= peakPly);
  const pivotMoment =
    candidateMoments.length > 0
      ? candidateMoments.reduce((best, cur) => (cur.winLoss > best.winLoss ? cur : best))
      : null;

  if (pivotMoment) {
    return {
      hit: {
        patternId: 'ENDGAME_AND_CONVERSION',
        subtype: 'BLOWN_WINNING_POSITION',
        gameId: game.id,
        ply: pivotMoment.ply,
        moveNumber: pivotMoment.moveNumber,
        playerColor: game.playerColor,
        phase: detectPhase(pivotMoment.fenBefore, pivotMoment.moveNumber),
        winLoss: pivotMoment.winLoss,
        detectorNote: `Avantage gagnant gâché (pic à ${game.peakPlayerWinChance.toFixed(1)}%, résultat final : ${game.result}) — pivot au coup ${pivotMoment.moveNumber} (${pivotMoment.playedSan}).`,
      },
      pivotMoment,
    };
  }

  // Fallback to largest player move drop from peakPly onward
  const candidateMoves = game.analyzedMoves.filter(
    (m) => m.color === game.playerColor && m.ply >= peakPly,
  );
  const fallbackMove =
    candidateMoves.length > 0
      ? candidateMoves.reduce((best, cur) => (cur.winLoss > best.winLoss ? cur : best))
      : game.analyzedMoves.find((m) => m.color === game.playerColor);

  if (!fallbackMove || fallbackMove.winLoss < 8) {
    return null;
  }

  return {
    hit: {
      patternId: 'ENDGAME_AND_CONVERSION',
      subtype: 'BLOWN_WINNING_POSITION',
      gameId: game.id,
      ply: fallbackMove.ply,
      moveNumber: fallbackMove.moveNumber,
      playerColor: game.playerColor,
      phase: detectPhase(fallbackMove.fenBefore, fallbackMove.moveNumber),
      winLoss: fallbackMove.winLoss,
      detectorNote: `Position gagnante gâchée (pic à ${game.peakPlayerWinChance.toFixed(1)}%, résultat final : ${game.result}) au coup ${fallbackMove.moveNumber} (${fallbackMove.san}).`,
    },
    pivotMoment: null,
  };
}
