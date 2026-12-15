import type { AnalyzedGame, KeyMoment, PatternHit } from '../contracts';
import { detectEdgePawnCapture } from './detectors/edgePawnCapture';
import {
  detectBlownWinningPosition,
  detectEndgameTechnique,
} from './detectors/endgameConversion';
import { detectForcedMate } from './detectors/forcedMate';
import { detectFork } from './detectors/fork';
import { detectHangingPiece } from './detectors/hangingPiece';
import { detectOpeningAndKingSafety } from './detectors/openingAndKingSafety';
import { detectPinOrSkewer } from './detectors/pinSkewer';
import { detectTimeManagement } from './detectors/timeTrouble';
import { detectPhase } from './phases';
import type { DetectorFn, KeyMomentContext } from './types';

const MOMENT_DETECTORS: DetectorFn[] = [
  detectForcedMate,
  detectHangingPiece,
  detectFork,
  detectPinOrSkewer,
  detectEdgePawnCapture,
  detectOpeningAndKingSafety,
  detectTimeManagement,
  detectEndgameTechnique,
];

export interface MomentHitBundle {
  hit: PatternHit;
  moment: KeyMoment | null;
}

export function buildKeyMomentContext(
  game: AnalyzedGame,
  moment: KeyMoment,
): KeyMomentContext {
  const moveIdx = game.analyzedMoves.findIndex((m) => m.ply === moment.ply);
  const previousMove = moveIdx > 0 ? (game.analyzedMoves[moveIdx - 1] ?? null) : null;

  return {
    moment,
    game: {
      id: game.id,
      url: game.url,
      platform: game.platform,
      timeClass: game.timeClass,
      initialTimeSec: game.initialTimeSec,
      incrementSec: game.incrementSec,
      playerColor: game.playerColor,
      eco: game.eco,
      openingName: game.openingName,
      result: game.result,
      peakPlayerWinChance: game.peakPlayerWinChance,
    },
    phase: detectPhase(moment.fenBefore, moment.moveNumber),
    previousMove,
  };
}

export function classifyGameMoments(game: AnalyzedGame): MomentHitBundle[] {
  const bundles: MomentHitBundle[] = [];
  const seenKeys = new Set<string>();

  for (const moment of game.keyMoments) {
    const ctx = buildKeyMomentContext(game, moment);
    for (const detector of MOMENT_DETECTORS) {
      const hit = detector(ctx);
      if (!hit) continue;
      const dedupeKey = `${hit.patternId}:${hit.subtype}:${hit.gameId}:${hit.ply}`;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      bundles.push({ hit, moment });
    }
  }

  const blown = detectBlownWinningPosition(game);
  if (blown) {
    const dedupeKey = `${blown.hit.patternId}:${blown.hit.subtype}:${blown.hit.gameId}:${blown.hit.ply}`;
    if (!seenKeys.has(dedupeKey)) {
      seenKeys.add(dedupeKey);
      bundles.push({ hit: blown.hit, moment: blown.pivotMoment });
    }
  }

  return bundles;
}
