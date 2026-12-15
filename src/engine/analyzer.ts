import {
  ENGINE_VERSION,
  type AnalysisProgress,
  type AnalyzedGame,
  type AnalyzedMove,
  type KeyMoment,
  type NormalizedGame,
  type PvLine,
  type RawEval,
} from '../contracts';
import { getCachedGame, putCachedGame } from './cache';
import type { StockfishWorkerPool } from './workerPool';
import {
  classifyMoveSeverity,
  computeWinLoss,
  evalToPlayerWinChance,
  isForcedMateTransition,
  toPlayerWinChance,
} from './winProbability';

const PASS1_DEPTH = 11;
const PASS2_DEPTH = 16;
const PASS2_MULTIPV = 3;

export interface AnalyzePipelineInput {
  username: string;
  games: NormalizedGame[];
  pool: StockfishWorkerPool;
  onProgress: (progress: AnalysisProgress) => void;
  signal?: AbortSignal;
}

function lineToRawEval(line: PvLine | undefined): RawEval {
  if (!line) {
    return { cp: 0, mate: null };
  }
  return {
    cp: line.cp,
    mate: line.mate,
    depth: line.depth,
    bestUci: line.pvUci[0],
    pvUci: line.pvUci,
  };
}

function isPawnCaptureSan(san: string): boolean {
  return /^[a-h]x/.test(san);
}

function isCandidateKeyMoment(
  move: AnalyzedMove,
  playerColor: 'white' | 'black',
): boolean {
  if (move.color !== playerColor) return false;
  if (move.winLoss >= 10) return true;
  if (isForcedMateTransition(move.evalBefore, move.evalAfter, playerColor)) {
    return true;
  }
  if (isPawnCaptureSan(move.san) && move.winLoss >= 6) {
    return true;
  }
  return false;
}

function finalizeAnalyzedGame(
  game: NormalizedGame,
  analyzedMoves: AnalyzedMove[],
  keyMoments: KeyMoment[],
): AnalyzedGame {
  const sortedMoments = [...keyMoments].sort((a, b) => a.ply - b.ply);
  const playerMoves = analyzedMoves.filter((m) => m.color === game.playerColor);
  let peakPlayerWinChance = toPlayerWinChance(50, game.playerColor);
  let totalWinLoss = 0;

  for (const pm of playerMoves) {
    peakPlayerWinChance = Math.max(
      peakPlayerWinChance,
      pm.playerWinBefore,
      pm.playerWinAfter,
    );
    totalWinLoss += pm.winLoss;
  }

  const avgWinLoss =
    playerMoves.length > 0
      ? Math.round((totalWinLoss / playerMoves.length) * 100) / 100
      : 0;

  return {
    ...game,
    engineVersion: ENGINE_VERSION,
    analyzedAt: new Date().toISOString(),
    analyzedMoves,
    keyMoments: sortedMoments,
    peakPlayerWinChance: Math.round(peakPlayerWinChance * 100) / 100,
    avgWinLoss,
  };
}

export async function analyzeGamesPipeline(
  input: AnalyzePipelineInput,
): Promise<AnalyzedGame[]> {
  const { username, games, pool, onProgress, signal } = input;

  const progress: AnalysisProgress = {
    stage: 'cache_check',
    message: 'Vérification du cache IndexedDB...',
    gamesFetched: games.length,
    gamesTarget: games.length,
    cachedCount: 0,
    reusedLichessCount: 0,
    pass1DoneGames: 0,
    pass1TotalGames: games.length,
    pass2DoneMoments: 0,
    pass2TotalMoments: 0,
    activeWorkers: 0,
    poolSize: pool.poolSize,
  };

  const emit = (patch: Partial<AnalysisProgress>) => {
    Object.assign(progress, patch);
    progress.activeWorkers = pool.getActiveCount();
    onProgress({ ...progress });
  };

  pool.setOnActivityChange((activeWorkers) => {
    progress.activeWorkers = activeWorkers;
    onProgress({ ...progress });
  });

  emit({ stage: 'cache_check' });

  const cachedByIndex = new Map<number, AnalyzedGame>();
  const uncachedIndices: number[] = [];

  for (let i = 0; i < games.length; i++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const g = games[i]!;
    const cached = await getCachedGame(g.platform, g.id);
    if (cached) {
      cachedByIndex.set(i, cached);
    } else {
      uncachedIndices.push(i);
    }
  }

  emit({
    cachedCount: cachedByIndex.size,
    message: `${cachedByIndex.size} partie(s) récupérée(s) depuis le cache local.`,
  });

  const pass1MovesByGameIdx = new Map<number, AnalyzedMove[]>();
  const candidateMoments: Array<{ gameIdx: number; moveIdx: number }> = [];

  const uncachedGamesNeedSfPass1 = uncachedIndices.filter(
    (idx) => !games[idx]!.hasPrecomputedEvals,
  );
  const lichessReusedCount = uncachedIndices.length - uncachedGamesNeedSfPass1.length;

  emit({
    stage: 'pass1',
    reusedLichessCount: lichessReusedCount,
    pass1DoneGames: cachedByIndex.size + lichessReusedCount,
    pass1TotalGames: games.length,
    message:
      uncachedGamesNeedSfPass1.length > 0
        ? `Passe 1 Stockfish (depth ${PASS1_DEPTH}) sur ${uncachedGamesNeedSfPass1.length} parties...`
        : 'Réutilisation des évaluations Lichess pour la Passe 1...',
  });

  for (const idx of uncachedIndices) {
    const game = games[idx]!;
    if (!game.hasPrecomputedEvals) continue;

    const analyzedMoves: AnalyzedMove[] = [];
    let prevEval: RawEval = { cp: 15, mate: null };

    for (let mIdx = 0; mIdx < game.moves.length; mIdx++) {
      const m = game.moves[mIdx]!;
      const evalAfter: RawEval = m.precomputedEvalAfter ?? prevEval;
      const { playerWinBefore, playerWinAfter, winLoss } = computeWinLoss(
        prevEval,
        evalAfter,
        game.playerColor,
      );
      const analyzedMove: AnalyzedMove = {
        ...m,
        evalBefore: prevEval,
        evalAfter,
        playerWinBefore,
        playerWinAfter,
        winLoss,
        severity: classifyMoveSeverity(winLoss),
        evalSource: 'lichess',
      };
      analyzedMoves.push(analyzedMove);
      if (isCandidateKeyMoment(analyzedMove, game.playerColor)) {
        candidateMoments.push({ gameIdx: idx, moveIdx: mIdx });
      }
      prevEval = evalAfter;
    }
    pass1MovesByGameIdx.set(idx, analyzedMoves);
  }

  let pass1Completed = cachedByIndex.size + lichessReusedCount;

  await Promise.all(
    uncachedGamesNeedSfPass1.map(async (idx) => {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const game = games[idx]!;
      if (game.moves.length === 0) {
        pass1MovesByGameIdx.set(idx, []);
        return;
      }

      const startEval: RawEval = { cp: 15, mate: null, depth: 0 };
      const afterEvals = await Promise.all(
        game.moves.map(async (m) => {
          const res = await pool.evaluate(
            { fen: m.fenAfter, depth: PASS1_DEPTH, multipv: 1 },
            signal,
          );
          return lineToRawEval(res.lines[0]);
        }),
      );

      const analyzedMoves: AnalyzedMove[] = [];
      for (let mIdx = 0; mIdx < game.moves.length; mIdx++) {
        const m = game.moves[mIdx]!;
        const evalBefore = mIdx === 0 ? startEval : afterEvals[mIdx - 1]!;
        const evalAfter = afterEvals[mIdx]!;
        const { playerWinBefore, playerWinAfter, winLoss } = computeWinLoss(
          evalBefore,
          evalAfter,
          game.playerColor,
        );
        const analyzedMove: AnalyzedMove = {
          ...m,
          evalBefore,
          evalAfter,
          playerWinBefore,
          playerWinAfter,
          winLoss,
          severity: classifyMoveSeverity(winLoss),
          evalSource: 'stockfish-pass1',
        };
        analyzedMoves.push(analyzedMove);
        if (isCandidateKeyMoment(analyzedMove, game.playerColor)) {
          candidateMoments.push({ gameIdx: idx, moveIdx: mIdx });
        }
      }

      pass1MovesByGameIdx.set(idx, analyzedMoves);
      pass1Completed++;
      emit({
        pass1DoneGames: pass1Completed,
        message: `Passe 1 Stockfish : ${pass1Completed}/${games.length} parties évaluées`,
      });
    }),
  );

  // Track Pass 2 remaining moments per game so each game persists immediately once done
  const remainingMomentsPerGame = new Map<number, number>();
  for (const cm of candidateMoments) {
    remainingMomentsPerGame.set(
      cm.gameIdx,
      (remainingMomentsPerGame.get(cm.gameIdx) ?? 0) + 1,
    );
  }

  const finalizedByIndex = new Map<number, AnalyzedGame>(cachedByIndex);
  for (const idx of uncachedIndices) {
    if ((remainingMomentsPerGame.get(idx) ?? 0) === 0) {
      const doneGame = finalizeAnalyzedGame(
        games[idx]!,
        pass1MovesByGameIdx.get(idx) ?? [],
        [],
      );
      finalizedByIndex.set(idx, doneGame);
      await putCachedGame(username, doneGame);
    }
  }

  let pass2Done = 0;
  emit({
    stage: 'pass2',
    pass2DoneMoments: 0,
    pass2TotalMoments: candidateMoments.length,
    message:
      candidateMoments.length > 0
        ? `Passe 2 MultiPV 3 (depth ${PASS2_DEPTH}) sur ${candidateMoments.length} moments charnières...`
        : 'Aucun moment charnière critique détecté, finalisation...',
  });

  const keyMomentsByGameIdx = new Map<number, KeyMoment[]>();

  await Promise.all(
    candidateMoments.map(async ({ gameIdx, moveIdx }) => {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const game = games[gameIdx]!;
      const analyzedMoves = pass1MovesByGameIdx.get(gameIdx)!;
      const move = analyzedMoves[moveIdx]!;

      const [beforeRes, afterRes] = await Promise.all([
        pool.evaluate(
          { fen: move.fenBefore, depth: PASS2_DEPTH, multipv: PASS2_MULTIPV },
          signal,
        ),
        pool.evaluate(
          { fen: move.fenAfter, depth: PASS2_DEPTH, multipv: PASS2_MULTIPV },
          signal,
        ),
      ]);

      const bestLine = beforeRes.lines[0];
      const secondLine = beforeRes.lines[1];
      const refutationTop = afterRes.lines[0];

      const refinedEvalBefore = bestLine ? lineToRawEval(bestLine) : move.evalBefore;
      const refinedEvalAfter = refutationTop ? lineToRawEval(refutationTop) : move.evalAfter;

      const { playerWinBefore, playerWinAfter, winLoss } = computeWinLoss(
        refinedEvalBefore,
        refinedEvalAfter,
        game.playerColor,
      );
      const severity = classifyMoveSeverity(winLoss);

      analyzedMoves[moveIdx] = {
        ...move,
        evalBefore: refinedEvalBefore,
        evalAfter: refinedEvalAfter,
        playerWinBefore,
        playerWinAfter,
        winLoss,
        severity,
        evalSource: 'stockfish-pass2',
      };

      const bestUci = bestLine?.pvUci[0] ?? beforeRes.bestMoveUci ?? move.uci;
      const bestSan = bestLine?.pvSan[0] ?? move.san;

      let bestSecondGapWin: number | null = null;
      if (bestLine && secondLine) {
        const w1 = evalToPlayerWinChance(bestLine, game.playerColor);
        const w2 = evalToPlayerWinChance(secondLine, game.playerColor);
        bestSecondGapWin = Math.max(0, Math.round((w1 - w2) * 100) / 100);
      }

      const mateTrans = isForcedMateTransition(
        refinedEvalBefore,
        refinedEvalAfter,
        game.playerColor,
      );

      if (
        bestUci !== move.uci &&
        (winLoss >= 10 || mateTrans || (isPawnCaptureSan(move.san) && winLoss >= 6))
      ) {
        const km: KeyMoment = {
          gameId: game.id,
          ply: move.ply,
          moveNumber: move.moveNumber,
          playerColor: game.playerColor,
          fenBefore: move.fenBefore,
          fenAfter: move.fenAfter,
          playedUci: move.uci,
          playedSan: move.san,
          bestUci,
          bestSan,
          evalBefore: refinedEvalBefore,
          evalAfter: refinedEvalAfter,
          playerWinBefore,
          playerWinAfter,
          winLoss,
          severity,
          bestLines:
            beforeRes.lines.length > 0
              ? beforeRes.lines
              : [
                  {
                    multipv: 1,
                    depth: PASS2_DEPTH,
                    cp: refinedEvalBefore.cp,
                    mate: refinedEvalBefore.mate,
                    pvUci: [bestUci],
                    pvSan: [bestSan],
                  },
                ],
          refutationLines: afterRes.lines,
          bestSecondGapWin,
          clockRemainingSec: move.clockRemainingSec,
          timeSpentSec: move.timeSpentSec,
        };

        const list = keyMomentsByGameIdx.get(gameIdx) ?? [];
        list.push(km);
        keyMomentsByGameIdx.set(gameIdx, list);
      }

      const left = (remainingMomentsPerGame.get(gameIdx) ?? 1) - 1;
      remainingMomentsPerGame.set(gameIdx, left);
      if (left === 0) {
        const doneGame = finalizeAnalyzedGame(
          game,
          analyzedMoves,
          keyMomentsByGameIdx.get(gameIdx) ?? [],
        );
        finalizedByIndex.set(gameIdx, doneGame);
        await putCachedGame(username, doneGame);
      }

      pass2Done++;
      emit({
        pass2DoneMoments: pass2Done,
        message: `Passe 2 MultiPV : ${pass2Done}/${candidateMoments.length} moments analysés`,
      });
    }),
  );

  return games.map((_, i) => finalizedByIndex.get(i)!);
}
