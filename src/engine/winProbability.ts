import type { MoveSeverity, PlayerColor, RawEval } from '../contracts';

/**
 * Lichess win probability curve from White's perspective (0..100).
 */
export function cpToWhiteWinChance(cp: number): number {
  const clamped = Math.max(-10000, Math.min(10000, cp));
  const raw = 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
  return Math.max(0, Math.min(100, raw));
}

export function evalToWhiteWinChance(
  ev: Pick<RawEval, 'cp' | 'mate'>,
): number {
  if (ev.mate !== null && ev.mate !== undefined) {
    if (ev.mate > 0) return 100;
    if (ev.mate < 0) return 0;
    return 50;
  }
  return cpToWhiteWinChance(ev.cp ?? 0);
}

export function toPlayerWinChance(
  whiteWinChance: number,
  playerColor: PlayerColor,
): number {
  const clamped = Math.max(0, Math.min(100, whiteWinChance));
  return playerColor === 'white' ? clamped : 100 - clamped;
}

export function evalToPlayerWinChance(
  ev: Pick<RawEval, 'cp' | 'mate'>,
  playerColor: PlayerColor,
): number {
  return toPlayerWinChance(evalToWhiteWinChance(ev), playerColor);
}

export function computeWinLoss(
  evalBefore: Pick<RawEval, 'cp' | 'mate'>,
  evalAfter: Pick<RawEval, 'cp' | 'mate'>,
  playerColor: PlayerColor,
): {
  playerWinBefore: number;
  playerWinAfter: number;
  winLoss: number;
} {
  const playerWinBefore = evalToPlayerWinChance(evalBefore, playerColor);
  const playerWinAfter = evalToPlayerWinChance(evalAfter, playerColor);
  const winLoss = Math.max(0, Math.round((playerWinBefore - playerWinAfter) * 100) / 100);
  return {
    playerWinBefore: Math.round(playerWinBefore * 100) / 100,
    playerWinAfter: Math.round(playerWinAfter * 100) / 100,
    winLoss,
  };
}

export function classifyMoveSeverity(winLoss: number): MoveSeverity {
  if (winLoss >= 20) return 'blunder';
  if (winLoss >= 12) return 'mistake';
  if (winLoss >= 6) return 'inaccuracy';
  return 'ok';
}

/**
 * Stockfish UCI always reports scores from the side-to-move's perspective.
 * Convert to White's perspective by negating when Black is to move.
 */
export function normalizeUciScoreToWhite(
  scoreType: 'cp' | 'mate',
  value: number,
  fen: string,
): { cp: number | null; mate: number | null } {
  const sideToMove = fen.split(' ')[1] === 'b' ? 'b' : 'w';
  const sign = sideToMove === 'b' ? -1 : 1;
  const normalized = value * sign;
  if (scoreType === 'mate') {
    return { cp: null, mate: normalized };
  }
  return { cp: normalized, mate: null };
}

/**
 * Checks whether a move created or lost a forced mate within N <= 5 moves.
 * `mate` in RawEval is always from White's perspective.
 */
export function isForcedMateTransition(
  evalBefore: Pick<RawEval, 'cp' | 'mate'>,
  evalAfter: Pick<RawEval, 'cp' | 'mate'>,
  playerColor: PlayerColor,
): boolean {
  const playerSign = playerColor === 'white' ? 1 : -1;
  const mateBeforeForPlayer =
    evalBefore.mate !== null && evalBefore.mate !== 0
      ? evalBefore.mate * playerSign
      : null;
  const mateAfterForPlayer =
    evalAfter.mate !== null && evalAfter.mate !== 0
      ? evalAfter.mate * playerSign
      : null;

  // Missed mate in <= 5: before had mate in 1..5 for player, after does not
  const hadPlayerMate =
    mateBeforeForPlayer !== null &&
    mateBeforeForPlayer > 0 &&
    mateBeforeForPlayer <= 5;
  const stillHasPlayerMate =
    mateAfterForPlayer !== null && mateAfterForPlayer > 0;
  if (hadPlayerMate && !stillHasPlayerMate) {
    return true;
  }

  // Allowed mate in <= 5: before opponent didn't have mate in 1..5, after opponent has mate in 1..5
  const oppHadMate =
    mateBeforeForPlayer !== null &&
    mateBeforeForPlayer < 0 &&
    Math.abs(mateBeforeForPlayer) <= 5;
  const oppHasMateAfter =
    mateAfterForPlayer !== null &&
    mateAfterForPlayer < 0 &&
    Math.abs(mateAfterForPlayer) <= 5;
  if (!oppHadMate && oppHasMateAfter) {
    return true;
  }

  return false;
}

export function formatEvalShort(ev: Pick<RawEval, 'cp' | 'mate'>): string {
  if (ev.mate !== null && ev.mate !== undefined) {
    return ev.mate > 0 ? `#${ev.mate}` : `#-${Math.abs(ev.mate)}`;
  }
  const pawns = (ev.cp ?? 0) / 100;
  return `${pawns >= 0 ? '+' : ''}${pawns.toFixed(2)}`;
}
