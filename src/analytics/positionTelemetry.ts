import { Chess, type Color, type Move, type Square } from 'chess.js';
import {
  CoachV2RequestPayloadSchema,
  type AnalyzedGame,
  type BoardStateDiff,
  type CoachV2RequestPayload,
  type CriticalMomentTelemetry,
  type InvestigationPlan,
  type KeyMoment,
  type MicroTelemetrySummary,
  type MoveNature,
  type NeutralMacroIndex,
  type PlayerColor,
  type ScoreContext,
  type TrackMatchSummary,
} from '../contracts';
import {
  NON_KING_PIECE_VALUES,
  applyUciSafe,
  coordsToSquare,
  getBoardMaterialTotal,
  getPieceAttackedSquares,
  oppositeChessColor,
  parseUciMove,
  squareToCoords,
  toChessColor,
} from './boardUtils';
import { classifyGameMoments } from './classifier';
import { getZeitnotThresholdSec } from './detectors/timeTrouble';
import { detectPhase } from './phases';

const CENTER_SQUARES = new Set<string>(['d4', 'e4', 'd5', 'e5']);

interface StaticBoardSnapshot {
  materialDiff: number;
  playerBishopPair: boolean;
  oppBishopPair: boolean;
  playerQueens: number;
  oppQueens: number;
  playerMinors: number;
  oppMinors: number;
  playerIsolatedPawns: number;
  oppIsolatedPawns: number;
  playerDoubledPawns: number;
  playerPassedPawns: number;
  centerControl: number;
  playerMobility: number;
  oppMobility: number;
  undevelopedMinors: number;
  rooksOnOpenFile: number;
  rooksOn7thRank: number;
  playerCastled: boolean;
  kingPawnShield: number;
  kingOpenFilesNearPlayer: number;
  kingRingPressure: number;
}

function countPawnFiles(chess: Chess, color: Color): number[] {
  const counts = [0, 0, 0, 0, 0, 0, 0, 0];
  for (const row of chess.board()) {
    for (const cell of row) {
      if (cell && cell.color === color && cell.type === 'p') {
        const coords = squareToCoords(cell.square);
        if (coords) counts[coords.file] = (counts[coords.file] ?? 0) + 1;
      }
    }
  }
  return counts;
}

function countPassedPawns(chess: Chess, color: Color): number {
  const myPawns: Array<{ file: number; rank: number }> = [];
  const oppPawns: Array<{ file: number; rank: number }> = [];

  for (const row of chess.board()) {
    for (const cell of row) {
      if (!cell || cell.type !== 'p') continue;
      const coords = squareToCoords(cell.square);
      if (!coords) continue;
      if (cell.color === color) myPawns.push(coords);
      else oppPawns.push(coords);
    }
  }

  let passed = 0;
  for (const p of myPawns) {
    const blocked = oppPawns.some((op) => {
      if (Math.abs(op.file - p.file) > 1) return false;
      return color === 'w' ? op.rank > p.rank : op.rank < p.rank;
    });
    if (!blocked) passed++;
  }
  return passed;
}

function captureSnapshot(
  chess: Chess,
  playerColor: PlayerColor,
  moveNumber: number,
): StaticBoardSnapshot {
  const pColor = toChessColor(playerColor);
  const oColor = oppositeChessColor(pColor);
  const board = chess.board();

  const materialDiff =
    getBoardMaterialTotal(chess, pColor) - getBoardMaterialTotal(chess, oColor);

  let pBishops = 0;
  let oBishops = 0;
  let pQueens = 0;
  let oQueens = 0;
  let pMinors = 0;
  let oMinors = 0;
  let undevelopedMinors = 0;
  let playerMobility = 0;
  let oppMobility = 0;
  let centerControl = 0;
  let playerKingSq: Square | null = null;

  const pPawnFiles = countPawnFiles(chess, pColor);
  const oPawnFiles = countPawnFiles(chess, oColor);
  let rooksOnOpenFile = 0;
  let rooksOn7thRank = 0;

  const homeRank = pColor === 'w' ? 0 : 7;
  const seventhRank = pColor === 'w' ? 6 : 1;

  for (const row of board) {
    for (const cell of row) {
      if (!cell) continue;
      const sq = cell.square;
      const coords = squareToCoords(sq);
      const attacks = getPieceAttackedSquares(chess, sq);

      if (cell.color === pColor) {
        if (cell.type === 'b') pBishops++;
        if (cell.type === 'q') pQueens++;
        if (cell.type === 'b' || cell.type === 'n') {
          pMinors++;
          if (moveNumber <= 15 && coords && coords.rank === homeRank) {
            undevelopedMinors++;
          }
        }
        if (cell.type === 'k') playerKingSq = sq;
        if (cell.type === 'r' && coords) {
          if (
            (pPawnFiles[coords.file] ?? 0) === 0 &&
            (oPawnFiles[coords.file] ?? 0) === 0
          ) {
            rooksOnOpenFile++;
          }
          if (coords.rank === seventhRank) {
            rooksOn7thRank++;
          }
        }
        if (cell.type !== 'k') {
          playerMobility += attacks.length;
        }
        if (CENTER_SQUARES.has(sq)) centerControl += 2;
        for (const a of attacks) {
          if (CENTER_SQUARES.has(a)) centerControl++;
        }
      } else {
        if (cell.type === 'b') oBishops++;
        if (cell.type === 'q') oQueens++;
        if (cell.type === 'b' || cell.type === 'n') oMinors++;
        if (cell.type !== 'k') {
          oppMobility += attacks.length;
        }
      }
    }
  }

  let playerIsolatedPawns = 0;
  let oppIsolatedPawns = 0;
  let playerDoubledPawns = 0;
  for (let f = 0; f < 8; f++) {
    const pCnt = pPawnFiles[f] ?? 0;
    if (pCnt > 1) playerDoubledPawns += pCnt - 1;
    if (pCnt > 0 && (pPawnFiles[f - 1] ?? 0) === 0 && (pPawnFiles[f + 1] ?? 0) === 0) {
      playerIsolatedPawns += pCnt;
    }
    const oCnt = oPawnFiles[f] ?? 0;
    if (oCnt > 0 && (oPawnFiles[f - 1] ?? 0) === 0 && (oPawnFiles[f + 1] ?? 0) === 0) {
      oppIsolatedPawns += oCnt;
    }
  }

  let playerCastled = false;
  let kingPawnShield = 0;
  let kingOpenFilesNearPlayer = 0;
  let kingRingPressure = 0;

  if (playerKingSq) {
    const kCoords = squareToCoords(playerKingSq);
    if (kCoords) {
      playerCastled =
        kCoords.rank === homeRank &&
        (kCoords.file >= 6 || kCoords.file <= 2);

      const shieldRank1 = pColor === 'w' ? 1 : 6;
      const shieldRank2 = pColor === 'w' ? 2 : 5;
      for (let df = -1; df <= 1; df++) {
        const f = kCoords.file + df;
        if (f < 0 || f > 7) continue;
        if ((pPawnFiles[f] ?? 0) === 0) {
          kingOpenFilesNearPlayer++;
        }
        const s1 = coordsToSquare(f, shieldRank1);
        const s2 = coordsToSquare(f, shieldRank2);
        const p1 = s1 ? chess.get(s1) : null;
        const p2 = s2 ? chess.get(s2) : null;
        if ((p1 && p1.color === pColor && p1.type === 'p') || (p2 && p2.color === pColor && p2.type === 'p')) {
          kingPawnShield++;
        }
      }

      const ringSquares = new Set<Square>();
      for (let df = -1; df <= 1; df++) {
        for (let dr = -1; dr <= 1; dr++) {
          if (df === 0 && dr === 0) continue;
          const rSq = coordsToSquare(kCoords.file + df, kCoords.rank + dr);
          if (rSq) ringSquares.add(rSq);
        }
      }
      for (const row of board) {
        for (const cell of row) {
          if (!cell || cell.color !== oColor) continue;
          const atk = getPieceAttackedSquares(chess, cell.square);
          for (const sq of atk) {
            if (ringSquares.has(sq)) kingRingPressure++;
          }
        }
      }
    }
  }

  return {
    materialDiff,
    playerBishopPair: pBishops >= 2,
    oppBishopPair: oBishops >= 2,
    playerQueens: pQueens,
    oppQueens: oQueens,
    playerMinors: pMinors,
    oppMinors: oMinors,
    playerIsolatedPawns,
    oppIsolatedPawns,
    playerDoubledPawns,
    playerPassedPawns: countPassedPawns(chess, playerColor === 'white' ? 'w' : 'b'),
    centerControl,
    playerMobility,
    oppMobility,
    undevelopedMinors,
    rooksOnOpenFile,
    rooksOn7thRank,
    playerCastled,
    kingPawnShield,
    kingOpenFilesNearPlayer,
    kingRingPressure,
  };
}

function replayBranch(
  startFen: string,
  firstUci: string,
  pvUci: string[],
  maxPlies = 4,
): Chess {
  const chess = new Chess(startFen);
  const sequence =
    pvUci.length > 0 && pvUci[0] === firstUci
      ? pvUci.slice(0, maxPlies)
      : [firstUci, ...pvUci].slice(0, maxPlies);

  for (const uci of sequence) {
    const parsed = parseUciMove(uci);
    if (!parsed) break;
    try {
      const m = chess.move(parsed);
      if (!m) break;
    } catch {
      break;
    }
  }
  return chess;
}

function classifyMoveNature(move: Move | null, playerColor: PlayerColor): MoveNature {
  if (!move) return 'quiet';
  if (move.san.startsWith('O-O')) return 'castling';
  if (move.san.includes('+') || move.san.includes('#')) return 'check';
  if (move.captured) {
    const pVal = NON_KING_PIECE_VALUES[move.piece];
    const cVal = NON_KING_PIECE_VALUES[move.captured];
    return Math.abs(pVal - cVal) <= 1 && pVal >= 3 ? 'trade_initiated' : 'capture';
  }
  if (move.piece === 'p') {
    const file = move.to[0];
    return file === 'd' || file === 'e' || file === 'c' ? 'pawn_push_center' : 'pawn_push_flank';
  }
  const fromRank = Number(move.from[1]);
  const toRank = Number(move.to[1]);
  const forward = playerColor === 'white' ? toRank > fromRank : toRank < fromRank;
  const backward = playerColor === 'white' ? toRank < fromRank : toRank > fromRank;
  if (forward) return 'advance';
  if (backward) return 'retreat';
  return 'quiet';
}

function classifyScoreContext(winBefore: number): ScoreContext {
  if (winBefore >= 70) return 'winning';
  if (winBefore < 30) return 'defending';
  return 'balanced';
}

export function computeBoardStateDiffAndFacts(moment: KeyMoment): {
  boardStateDiff: BoardStateDiff;
  objectiveFacts: string[];
  movedPiece: 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
  moveNature: MoveNature;
} {
  const beforeChess = new Chess(moment.fenBefore);
  const beforeSnap = captureSnapshot(
    beforeChess,
    moment.playerColor,
    moment.moveNumber,
  );

  const playedApplied = applyUciSafe(moment.fenBefore, moment.playedUci);
  const movedPiece = playedApplied?.move.piece ?? 'p';
  const moveNature = classifyMoveNature(playedApplied?.move ?? null, moment.playerColor);

  const refPvUci = moment.refutationLines[0]?.pvUci ?? [];
  const bestPvUci = moment.bestLines[0]?.pvUci ?? [moment.bestUci];

  const playedBranchChess = replayBranch(
    moment.fenBefore,
    moment.playedUci,
    refPvUci.length > 0 ? [moment.playedUci, ...refPvUci] : [moment.playedUci],
    4,
  );
  const bestBranchChess = replayBranch(
    moment.fenBefore,
    moment.bestUci,
    bestPvUci,
    4,
  );

  const playedSnap = captureSnapshot(
    playedBranchChess,
    moment.playerColor,
    moment.moveNumber,
  );
  const bestSnap = captureSnapshot(
    bestBranchChess,
    moment.playerColor,
    moment.moveNumber,
  );

  const immediatePlayedSnap = playedApplied
    ? captureSnapshot(playedApplied.chess, moment.playerColor, moment.moveNumber)
    : playedSnap;
  const immediateBestApplied = applyUciSafe(moment.fenBefore, moment.bestUci);
  const immediateBestSnap = immediateBestApplied
    ? captureSnapshot(
        immediateBestApplied.chess,
        moment.playerColor,
        moment.moveNumber,
      )
    : bestSnap;

  const knightOnRim =
    movedPiece === 'n' &&
    Boolean(playedApplied) &&
    (playedApplied!.move.to.startsWith('a') ||
      playedApplied!.move.to.startsWith('h'));

  const diff: BoardStateDiff = {
    playedPvMaterialDelta: playedSnap.materialDiff - beforeSnap.materialDiff,
    bestPvMaterialDelta: bestSnap.materialDiff - beforeSnap.materialDiff,
    bishopPairLost:
      beforeSnap.playerBishopPair && !playedSnap.playerBishopPair,
    bishopPairKeptInBest:
      beforeSnap.playerBishopPair && bestSnap.playerBishopPair,
    queenTradeInitiated:
      beforeSnap.playerQueens > 0 &&
      beforeSnap.oppQueens > 0 &&
      playedSnap.playerQueens < beforeSnap.playerQueens &&
      playedSnap.oppQueens < beforeSnap.oppQueens,
    queenTradeAvoidedInBest:
      bestSnap.playerQueens === beforeSnap.playerQueens &&
      bestSnap.oppQueens === beforeSnap.oppQueens,
    minorTradeInitiated:
      playedSnap.playerMinors < beforeSnap.playerMinors &&
      playedSnap.oppMinors < beforeSnap.oppMinors,
    playerIsolatedPawnsDelta:
      playedSnap.playerIsolatedPawns - bestSnap.playerIsolatedPawns,
    playerDoubledPawnsDelta:
      playedSnap.playerDoubledPawns - bestSnap.playerDoubledPawns,
    opponentIsolatedPawnsRepaired:
      playedSnap.oppIsolatedPawns < beforeSnap.oppIsolatedPawns &&
      bestSnap.oppIsolatedPawns >= beforeSnap.oppIsolatedPawns,
    playerPassedPawnsDelta:
      playedSnap.playerPassedPawns - bestSnap.playerPassedPawns,
    centerControlDelta: playedSnap.centerControl - bestSnap.centerControl,
    playerMobilityDelta: playedSnap.playerMobility - bestSnap.playerMobility,
    opponentMobilityDelta: playedSnap.oppMobility - bestSnap.oppMobility,
    undevelopedMinorsCount: immediatePlayedSnap.undevelopedMinors,
    knightOnRim,
    rooksOnOpenFileDelta:
      playedSnap.rooksOnOpenFile - bestSnap.rooksOnOpenFile,
    rooksOn7thRankDelta: playedSnap.rooksOn7thRank - bestSnap.rooksOn7thRank,
    playerCastledInPlayed: immediatePlayedSnap.playerCastled,
    playerCastledInBest: immediateBestSnap.playerCastled,
    kingPawnShieldDelta: playedSnap.kingPawnShield - bestSnap.kingPawnShield,
    kingOpenFilesNearPlayerDelta:
      playedSnap.kingOpenFilesNearPlayer - bestSnap.kingOpenFilesNearPlayer,
    kingRingPressureDelta:
      playedSnap.kingRingPressure - bestSnap.kingRingPressure,
  };

  // Build crisp, strictly verified factual observations
  const facts: string[] = [];
  const matGap = diff.playedPvMaterialDelta - diff.bestPvMaterialDelta;

  if (moment.bestSecondGapWin !== null && moment.bestSecondGapWin >= 12) {
    facts.push(
      `Coup critique unique manqué : écart PV1 (${moment.bestSan}) vs PV2 de +${moment.bestSecondGapWin.toFixed(1)}% Win`,
    );
  } else if (moment.bestSecondGapWin !== null && moment.bestSecondGapWin < 12) {
    if (matGap > -2 && moment.winLoss < 25) {
      facts.push(
        `Erreur stratégique / positionnelle : écart PV1/PV2 modéré (${moment.bestSecondGapWin.toFixed(1)}% Win)`,
      );
    } else {
      facts.push(
        `Gaffe lourde alors que plusieurs coups sûrs existaient (écart PV1/PV2 : ${moment.bestSecondGapWin.toFixed(1)}%)`,
      );
    }
  }

  if (matGap <= -2) {
    facts.push(
      `Bilan matériel PV défavorable (${diff.playedPvMaterialDelta >= 0 ? '+' : ''}${diff.playedPvMaterialDelta} pts vs ${diff.bestPvMaterialDelta >= 0 ? '+' : ''}${diff.bestPvMaterialDelta} pts sur ${moment.bestSan})`,
    );
  }

  if (diff.bishopPairLost && diff.bishopPairKeptInBest) {
    facts.push(`Cède la paire de fous alors que ${moment.bestSan} la conservait`);
  }

  if (diff.queenTradeInitiated && diff.queenTradeAvoidedInBest && matGap > -2) {
    facts.push(`Provoque l'échange des Dames alors que ${moment.bestSan} gardait les Dames sur l'échiquier`);
  }

  if (diff.opponentIsolatedPawnsRepaired) {
    facts.push(`Répare la structure adverse en supprimant un pion isolé ennemi`);
  }

  if (diff.playerIsolatedPawnsDelta > 0 || diff.playerDoubledPawnsDelta > 0) {
    facts.push(
      `Dégrade sa structure de pions (+${Math.max(0, diff.playerIsolatedPawnsDelta)} isolé(s), +${Math.max(0, diff.playerDoubledPawnsDelta)} doublé(s) vs ${moment.bestSan})`,
    );
  }

  if (!diff.playerCastledInPlayed && diff.playerCastledInBest) {
    facts.push(`Retarde le roque alors que ${moment.bestSan} mettait le roi à l'abri`);
  }

  if (diff.kingPawnShieldDelta < 0 || diff.kingRingPressureDelta >= 2 || diff.kingOpenFilesNearPlayerDelta > 0) {
    facts.push(
      `Affaiblit la sécurité du roi (bouclier ${diff.kingPawnShieldDelta >= 0 ? '+' : ''}${diff.kingPawnShieldDelta}, pression anneau roi ${diff.kingRingPressureDelta >= 0 ? '+' : ''}${diff.kingRingPressureDelta})`,
    );
  }

  if (diff.opponentMobilityDelta >= 6) {
    facts.push(
      `Libère fortement l'activité adverse (+${diff.opponentMobilityDelta} cases d'attaque/mobilité ennemies vs ${moment.bestSan})`,
    );
  } else if (diff.playerMobilityDelta <= -6) {
    facts.push(
      `Réduit sa propre activité de pièces (${diff.playerMobilityDelta} mobilité vs ${moment.bestSan})`,
    );
  }

  if (diff.knightOnRim) {
    facts.push(`Place un cavalier au bord (${playedApplied?.move.to}) en perdant en influence centrale`);
  }

  if (diff.centerControlDelta <= -3) {
    facts.push(`Cède le contrôle central (${diff.centerControlDelta} unités d'influence vs ${moment.bestSan})`);
  }

  if (facts.length === 0) {
    facts.push(
      `${moment.playedSan} perd ${moment.winLoss.toFixed(1)}% de probabilité de gain face à ${moment.bestSan}`,
    );
  }

  return {
    boardStateDiff: diff,
    objectiveFacts: facts.slice(0, 6),
    movedPiece,
    moveNature,
  };
}

export interface PositionTelemetryOutput {
  payload: CoachV2RequestPayload;
  examplesById: Record<string, CriticalMomentTelemetry>;
}

export function extractPositionTelemetry(input: {
  analyzedGames: AnalyzedGame[];
  macroIndex: NeutralMacroIndex;
  investigationPlan: InvestigationPlan;
  trackIdsByGameId: Map<string, string[]>;
  trackMatchSummaries: TrackMatchSummary[];
}): PositionTelemetryOutput {
  const {
    analyzedGames,
    macroIndex,
    investigationPlan,
    trackIdsByGameId,
    trackMatchSummaries,
  } = input;

  let totalPlayerMoves = 0;
  let totalWinLoss = 0;

  const phaseAcc = {
    opening: { moves: 0, totalWinLoss: 0, blunders: 0 },
    middlegame: { moves: 0, totalWinLoss: 0, blunders: 0 },
    endgame: { moves: 0, totalWinLoss: 0, blunders: 0 },
  };
  const pieceAcc: Record<string, { moves: number; totalWinLoss: number }> = {
    p: { moves: 0, totalWinLoss: 0 },
    n: { moves: 0, totalWinLoss: 0 },
    b: { moves: 0, totalWinLoss: 0 },
    r: { moves: 0, totalWinLoss: 0 },
    q: { moves: 0, totalWinLoss: 0 },
    k: { moves: 0, totalWinLoss: 0 },
  };
  const scoreContextAcc = {
    winning: { moves: 0, totalWinLoss: 0 },
    balanced: { moves: 0, totalWinLoss: 0 },
    defending: { moves: 0, totalWinLoss: 0 },
  };

  let tacticalErrorsCount = 0;
  let strategicErrorsCount = 0;
  let tacticalWinLoss = 0;
  let strategicWinLoss = 0;
  let slowErosionGamesCount = 0;

  let winningPositionsReached = 0;
  let winningPositionsConverted = 0;
  let winningPositionsBlown = 0;
  let zeitnotBlunders = 0;
  let zeitnotMoves = 0;
  let impulsiveBlunders = 0;

  const secondaryTacticalAnnotations: Record<string, number> = {};
  const momentSecondaryTag = new Map<string, string>();

  const allCandidateMoments: Array<{
    game: AnalyzedGame;
    moment: KeyMoment;
    trackIds: string[];
  }> = [];

  for (const game of analyzedGames) {
    if (game.peakPlayerWinChance >= 88) {
      winningPositionsReached++;
      if (game.result === 'win') winningPositionsConverted++;
      else winningPositionsBlown++;
    }

    const zeitnotThreshold = getZeitnotThresholdSec(
      game.timeClass,
      game.initialTimeSec,
    );

    const playerMoves = game.analyzedMoves.filter(
      (m) => m.color === game.playerColor,
    );
    let gameInaccuraciesOrSmallMistakes = 0;
    let gameMajorBlunders = 0;

    for (const m of playerMoves) {
      totalPlayerMoves++;
      totalWinLoss += m.winLoss;

      const phase = detectPhase(m.fenBefore, m.moveNumber);
      phaseAcc[phase].moves++;
      phaseAcc[phase].totalWinLoss += m.winLoss;
      if (m.severity === 'blunder') {
        phaseAcc[phase].blunders++;
        gameMajorBlunders++;
      } else if (m.winLoss >= 4 && m.winLoss < 15) {
        gameInaccuraciesOrSmallMistakes++;
      }

      const applied = applyUciSafe(m.fenBefore, m.uci);
      const pieceKey = applied?.move.piece ?? 'p';
      const pEntry = pieceAcc[pieceKey] ?? { moves: 0, totalWinLoss: 0 };
      pEntry.moves++;
      pEntry.totalWinLoss += m.winLoss;
      pieceAcc[pieceKey] = pEntry;

      const sCtx = classifyScoreContext(m.playerWinBefore);
      scoreContextAcc[sCtx].moves++;
      scoreContextAcc[sCtx].totalWinLoss += m.winLoss;

      if (m.clockRemainingSec !== null && game.initialTimeSec > 0) {
        if (m.clockRemainingSec < zeitnotThreshold) {
          zeitnotMoves++;
          if (m.winLoss >= 15) zeitnotBlunders++;
        } else if (
          m.winLoss >= 18 &&
          m.moveNumber > 5 &&
          m.timeSpentSec !== null &&
          m.timeSpentSec < 3 &&
          m.clockRemainingSec > game.initialTimeSec * 0.4
        ) {
          impulsiveBlunders++;
        }
      }
    }

    if (
      game.result === 'loss' &&
      gameMajorBlunders === 0 &&
      gameInaccuraciesOrSmallMistakes >= 4
    ) {
      slowErosionGamesCount++;
    }

    // Optional non-exclusive secondary annotations from V1 detectors
    const bundles = classifyGameMoments(game);
    for (const b of bundles) {
      secondaryTacticalAnnotations[b.hit.patternId] =
        (secondaryTacticalAnnotations[b.hit.patternId] ?? 0) + 1;
      const key = `${game.id}:${b.hit.ply}`;
      if (!momentSecondaryTag.has(key)) {
        momentSecondaryTag.set(key, `${b.hit.patternId}:${b.hit.subtype}`);
      }
    }

    const trackIds = trackIdsByGameId.get(game.id) ?? [];
    for (const km of game.keyMoments) {
      if (km.bestSecondGapWin !== null) {
        if (km.bestSecondGapWin >= 12 || km.winLoss >= 25) {
          tacticalErrorsCount++;
          tacticalWinLoss += km.winLoss;
        } else {
          strategicErrorsCount++;
          strategicWinLoss += km.winLoss;
        }
      }
      if (km.winLoss >= 8) {
        allCandidateMoments.push({ game, moment: km, trackIds });
      }
    }
  }

  // Select 18..25 most instructive critical moments ensuring every track is represented (max 2/game)
  const sortedCandidates = [...allCandidateMoments].sort(
    (a, b) => b.moment.winLoss - a.moment.winLoss,
  );
  const chosen: typeof sortedCandidates = [];
  const chosenKeys = new Set<string>();
  const countPerGame = new Map<string, number>();

  function tryPick(item: (typeof sortedCandidates)[number]): boolean {
    const k = `${item.game.id}:${item.moment.ply}`;
    if (chosenKeys.has(k)) return false;
    if ((countPerGame.get(item.game.id) ?? 0) >= 2) return false;
    chosenKeys.add(k);
    countPerGame.set(item.game.id, (countPerGame.get(item.game.id) ?? 0) + 1);
    chosen.push(item);
    return true;
  }

  // Pass A: up to 3 moments per trackId
  for (const track of investigationPlan.tracks) {
    let pickedForTrack = 0;
    for (const item of sortedCandidates) {
      if (pickedForTrack >= 3 || chosen.length >= 24) break;
      if (!item.trackIds.includes(track.trackId)) continue;
      if (tryPick(item)) pickedForTrack++;
    }
  }

  // Pass B: fill up to 22 moments overall with highest winLoss moments
  for (const item of sortedCandidates) {
    if (chosen.length >= 22) break;
    tryPick(item);
  }

  const examplesById: Record<string, CriticalMomentTelemetry> = {};
  const criticalMoments: CriticalMomentTelemetry[] = chosen.map((item, idx) => {
    const exampleId = `EX-${String(idx + 1).padStart(2, '0')}`;
    const { game, moment, trackIds } = item;
    const { boardStateDiff, objectiveFacts, movedPiece, moveNature } =
      computeBoardStateDiffAndFacts(moment);

    const telemetry: CriticalMomentTelemetry = {
      exampleId,
      gameId: game.id,
      gameUrl: game.url,
      trackIds,
      ply: moment.ply,
      moveNumber: moment.moveNumber,
      playerColor: moment.playerColor,
      phase: detectPhase(moment.fenBefore, moment.moveNumber),
      movedPiece,
      moveNature,
      scoreContext: classifyScoreContext(moment.playerWinBefore),
      fenBefore: moment.fenBefore,
      fenAfter: moment.fenAfter,
      playedUci: moment.playedUci,
      playedSan: moment.playedSan,
      bestUci: moment.bestUci,
      bestSan: moment.bestSan,
      bestPvSan: moment.bestLines[0]?.pvSan ?? [moment.bestSan],
      refutationPvSan: moment.refutationLines[0]?.pvSan ?? [],
      evalBefore: moment.evalBefore,
      evalAfter: moment.evalAfter,
      winLoss: moment.winLoss,
      pvGapWin: moment.bestSecondGapWin,
      clockRemainingSec: moment.clockRemainingSec,
      timeSpentSec: moment.timeSpentSec,
      boardStateDiff,
      objectiveFacts,
      secondaryTacticalTag: momentSecondaryTag.get(`${game.id}:${moment.ply}`) ?? null,
    };

    examplesById[exampleId] = telemetry;
    return telemetry;
  });

  const winLossByPiece: MicroTelemetrySummary['winLossByPiece'] = {};
  for (const [k, v] of Object.entries(pieceAcc)) {
    winLossByPiece[k] = {
      moves: v.moves,
      totalWinLoss: Math.round(v.totalWinLoss * 100) / 100,
      avgWinLoss: v.moves > 0 ? Math.round((v.totalWinLoss / v.moves) * 100) / 100 : 0,
    };
  }

  const microTelemetrySummary: MicroTelemetrySummary = {
    gamesAnalyzedByStockfish: analyzedGames.length,
    totalPlayerMoves,
    avgWinLossPerMove:
      totalPlayerMoves > 0
        ? Math.round((totalWinLoss / totalPlayerMoves) * 100) / 100
        : 0,
    winLossByPhase: {
      opening: {
        moves: phaseAcc.opening.moves,
        avgWinLoss:
          phaseAcc.opening.moves > 0
            ? Math.round((phaseAcc.opening.totalWinLoss / phaseAcc.opening.moves) * 100) / 100
            : 0,
        blunders: phaseAcc.opening.blunders,
      },
      middlegame: {
        moves: phaseAcc.middlegame.moves,
        avgWinLoss:
          phaseAcc.middlegame.moves > 0
            ? Math.round((phaseAcc.middlegame.totalWinLoss / phaseAcc.middlegame.moves) * 100) / 100
            : 0,
        blunders: phaseAcc.middlegame.blunders,
      },
      endgame: {
        moves: phaseAcc.endgame.moves,
        avgWinLoss:
          phaseAcc.endgame.moves > 0
            ? Math.round((phaseAcc.endgame.totalWinLoss / phaseAcc.endgame.moves) * 100) / 100
            : 0,
        blunders: phaseAcc.endgame.blunders,
      },
    },
    winLossByPiece,
    winLossByScoreContext: {
      winning: {
        moves: scoreContextAcc.winning.moves,
        totalWinLoss: Math.round(scoreContextAcc.winning.totalWinLoss * 100) / 100,
      },
      balanced: {
        moves: scoreContextAcc.balanced.moves,
        totalWinLoss: Math.round(scoreContextAcc.balanced.totalWinLoss * 100) / 100,
      },
      defending: {
        moves: scoreContextAcc.defending.moves,
        totalWinLoss: Math.round(scoreContextAcc.defending.totalWinLoss * 100) / 100,
      },
    },
    tacticalVsStrategic: {
      tacticalErrorsCount,
      strategicErrorsCount,
      tacticalWinLoss: Math.round(tacticalWinLoss * 100) / 100,
      strategicWinLoss: Math.round(strategicWinLoss * 100) / 100,
    },
    slowErosionGamesCount,
    conversionStats: {
      winningPositionsReached,
      winningPositionsConverted,
      winningPositionsBlown,
      conversionRatePct:
        winningPositionsReached > 0
          ? Math.round((winningPositionsConverted / winningPositionsReached) * 1000) / 10
          : 100,
    },
    clockStats: {
      zeitnotBlunders,
      zeitnotMoves,
      impulsiveBlunders,
    },
    secondaryTacticalAnnotations,
  };

  const payload = CoachV2RequestPayloadSchema.parse({
    macroIndex,
    investigationPlan,
    trackMatchSummaries,
    microTelemetrySummary,
    criticalMoments,
  });

  return { payload, examplesById };
}
