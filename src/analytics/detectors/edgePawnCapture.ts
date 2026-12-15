import { Chess } from 'chess.js';
import type { PatternHit } from '../../contracts';
import { applyUciSafe, centerFileDistance } from '../boardUtils';
import type { KeyMomentContext } from '../types';

export function detectEdgePawnCapture(ctx: KeyMomentContext): PatternHit | null {
  const { moment, game, phase } = ctx;
  if (moment.winLoss < 6) return null;

  const played = applyUciSafe(moment.fenBefore, moment.playedUci);
  if (!played) return null;
  if (played.move.piece !== 'p' || !played.move.captured) return null;

  const playedFromDist = centerFileDistance(played.move.from);
  const playedToDist = centerFileDistance(played.move.to);

  // Played pawn capture must move AWAY from center (d/e)
  if (playedToDist <= playedFromDist) return null;

  // Check all legal pawn captures from fenBefore
  const chessBefore = new Chess(moment.fenBefore);
  const legalMoves = chessBefore.moves({ verbose: true });

  const bestUci = moment.bestUci;
  const inwardBestCapture = legalMoves.find((m) => {
    if (m.piece !== 'p' || !m.captured) return false;
    const uci = `${m.from}${m.to}${m.promotion ?? ''}`;
    if (uci !== bestUci || uci === moment.playedUci) return false;
    const fromDist = centerFileDistance(m.from);
    const toDist = centerFileDistance(m.to);
    return toDist < fromDist;
  });

  if (!inwardBestCapture) return null;

  return {
    patternId: 'EDGE_PAWN_CAPTURE',
    subtype: 'OUTWARD_PAWN_CAPTURE',
    gameId: game.id,
    ply: moment.ply,
    moveNumber: moment.moveNumber,
    playerColor: moment.playerColor,
    phase,
    winLoss: moment.winLoss,
    detectorNote: `Prise de pion vers le bord (${moment.playedSan}) au lieu de reprendre vers le centre (${inwardBestCapture.san}), perdant ${moment.winLoss.toFixed(1)}% de gain.`,
  };
}
