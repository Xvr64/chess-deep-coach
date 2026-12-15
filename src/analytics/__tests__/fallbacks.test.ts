import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import {
  CoachReportSchema,
  ENGINE_VERSION,
  InvestigationPlanSchema,
  type AnalyzedGame,
  type NormalizedGame,
} from '../../contracts';
import { buildFallbackCoachReport } from '../fallbackCoach';
import { buildFallbackInvestigationPlan } from '../fallbackInvestigator';
import { indexGamesNeutrally } from '../neutralIndexer';
import { extractPositionTelemetry } from '../positionTelemetry';
import { executeInvestigationPlan } from '../queryExecutor';

function makeRealGame(id: string, color: 'white' | 'black', result: 'win' | 'loss'): AnalyzedGame {
  const chess = new Chess();
  const sans = ['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'd5', 'Nf3', 'Be7', 'Bf4', 'O-O', 'e3', 'c6'];
  const moves = [];
  for (let i = 0; i < sans.length; i++) {
    const before = chess.fen();
    const m = chess.move(sans[i]!);
    if (!m) throw new Error('Illegal test SAN');
    moves.push({
      ply: i + 1,
      moveNumber: Math.floor(i / 2) + 1,
      color: (m.color === 'w' ? 'white' : 'black') as 'white' | 'black',
      san: m.san,
      uci: `${m.from}${m.to}`,
      fenBefore: before,
      fenAfter: chess.fen(),
      clockRemainingSec: 120,
      timeSpentSec: 5,
      precomputedEvalAfter: null,
    });
  }

  const targetMove = moves[9]!; // 5...O-O (black) or pick move[8] for white
  const keyMove = color === 'white' ? moves[8]! : targetMove;

  const base: NormalizedGame = {
    id,
    platform: 'lichess',
    url: `https://lichess.org/${id}`,
    playedAt: '2026-12-01T10:00:00Z',
    timeClass: 'blitz',
    initialTimeSec: 180,
    incrementSec: 0,
    playerColor: color,
    playerRating: 1650,
    opponentRating: 1640,
    opponentUsername: 'Opp',
    result,
    termination: 'resign',
    eco: 'D37',
    openingName: 'Queen Gambit Declined',
    pgn: '',
    moves,
    hasPrecomputedEvals: false,
  };

  return {
    ...base,
    engineVersion: ENGINE_VERSION,
    analyzedAt: '2026-12-01T10:10:00Z',
    analyzedMoves: moves.map((m) => ({
      ...m,
      evalBefore: { cp: 20, mate: null },
      evalAfter: { cp: -180, mate: null },
      playerWinBefore: 52,
      playerWinAfter: 30,
      winLoss: m.ply === keyMove.ply ? 22 : 1,
      severity: m.ply === keyMove.ply ? 'blunder' : 'ok',
      evalSource: 'stockfish-pass2',
    })),
    keyMoments: [
      {
        gameId: id,
        ply: keyMove.ply,
        moveNumber: keyMove.moveNumber,
        playerColor: color,
        fenBefore: keyMove.fenBefore,
        fenAfter: keyMove.fenAfter,
        playedUci: keyMove.uci,
        playedSan: keyMove.san,
        bestUci: color === 'white' ? 'e2e3' : 'c7c6',
        bestSan: color === 'white' ? 'e3' : 'c6',
        evalBefore: { cp: 20, mate: null },
        evalAfter: { cp: -180, mate: null },
        playerWinBefore: 52,
        playerWinAfter: 30,
        winLoss: 22,
        severity: 'blunder',
        bestLines: [
          {
            multipv: 1,
            depth: 16,
            cp: 20,
            mate: null,
            pvUci: [color === 'white' ? 'e2e3' : 'c7c6'],
            pvSan: [color === 'white' ? 'e3' : 'c6'],
          },
        ],
        refutationLines: [],
        bestSecondGapWin: 14,
        clockRemainingSec: 120,
        timeSpentSec: 5,
      },
    ],
    peakPlayerWinChance: 90,
    avgWinLoss: 4,
  };
}

describe('V2 deterministic fallbacks', () => {
  it('produces valid Zod InvestigationPlan and CoachReport with zero hallucinated exampleIds', () => {
    const analyzedGames: AnalyzedGame[] = [
      makeRealGame('fg1', 'black', 'loss'),
      makeRealGame('fg2', 'black', 'loss'),
      makeRealGame('fg3', 'black', 'loss'),
      makeRealGame('fg4', 'black', 'loss'),
      makeRealGame('fg5', 'black', 'loss'),
      makeRealGame('fg6', 'white', 'win'),
    ];

    const { records, macroIndex } = indexGamesNeutrally(analyzedGames, {
      username: 'TestUser',
      platform: 'lichess',
      timeClass: 'blitz',
      scope: 'last_100',
    });

    const plan = InvestigationPlanSchema.parse(
      buildFallbackInvestigationPlan(macroIndex),
    );
    expect(plan.planSource).toBe('deterministic_fallback');
    expect(plan.tracks.length).toBeGreaterThanOrEqual(2);

    const exec = executeInvestigationPlan(records, analyzedGames, plan);
    const { payload, examplesById } = extractPositionTelemetry({
      analyzedGames,
      macroIndex,
      investigationPlan: plan,
      trackIdsByGameId: exec.trackIdsByGameId,
      trackMatchSummaries: exec.trackMatchSummaries,
    });

    const report = CoachReportSchema.parse(buildFallbackCoachReport(payload));
    expect(report.reportSource).toBe('deterministic_fallback');
    expect(report.next20GamesActionPlan.length).toBeGreaterThanOrEqual(3);

    for (const w of report.discoveredWeaknesses) {
      for (const id of w.exampleIds) {
        expect(examplesById[id]).toBeDefined();
      }
    }
    for (const f of report.investigationFindings) {
      for (const id of f.exampleIds) {
        expect(examplesById[id]).toBeDefined();
      }
    }
  });
});
