import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import {
  CoachReportSchema,
  ENGINE_VERSION,
  InvestigationPlanSchema,
  type AnalyzedGame,
  type NeutralMacroIndex,
  type NormalizedGame,
  type ScoreStat,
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

function makeStat(
  games: number,
  scorePct: number,
  statisticallyMeaningful: boolean,
  quickLossRatePct = 10,
): ScoreStat {
  const wins = Math.round((games * scorePct) / 100);
  const losses = Math.max(0, games - wins);
  return {
    games,
    wins,
    draws: 0,
    losses,
    scorePct,
    avgMoves: 32,
    quickLossRatePct,
    statisticallyMeaningful,
  };
}

function makeBaseMacroIndex(overallScorePct: number, overallGames = 60): NeutralMacroIndex {
  const neutral = makeStat(overallGames, overallScorePct, overallGames >= 8);
  return {
    playerMeta: {
      username: 'EricRosenTest',
      platform: 'lichess',
      timeClass: 'blitz',
      scope: 'last_100',
      totalGamesIndexed: overallGames,
      dateRangeStart: '2026-10-01',
      dateRangeEnd: '2026-12-15',
      averageRating: 2400,
      overall: neutral,
      white: makeStat(Math.floor(overallGames / 2), overallScorePct, overallGames >= 16),
      black: makeStat(Math.ceil(overallGames / 2), overallScorePct, overallGames >= 16),
    },
    chronologicalEvolution: [{ label: 'T1', games: overallGames, scorePct: overallScorePct, avgRating: 2400 }],
    repertoire: { white: [], black: [], recurringEarlyPositions: [] },
    endgameMatrix: [],
    gameStructure: { durationBuckets: [], castlingStats: [], lossTerminations: [] },
    psychologyAndContext: {
      afterWin: neutral,
      afterLoss: neutral,
      afterLosingStreak2Plus: neutral,
      sessionEarly1To3: neutral,
      sessionLate4Plus: neutral,
      vsHigherRated: neutral,
      vsSimilarRated: neutral,
      vsLowerRated: neutral,
      lowTimeGames: neutral,
      normalTimeGames: neutral,
    },
  };
}

describe('buildFallbackInvestigationPlan statistical discipline & delta invariants', () => {
  it('EricRosen regression: ignores non-meaningful 5-game 1.Nf3 and >= average afterLoss (80% vs 78%), picks meaningful leak with exact delta', () => {
    const idx = makeBaseMacroIndex(78, 80);
    idx.repertoire.white = [
      {
        firstMove: 'Nf3',
        stats: makeStat(5, 60, false),
        replies: [
          {
            move: 'd5',
            eco: 'A06',
            openingName: 'Reti',
            stats: makeStat(5, 60, false),
          },
        ],
      },
    ];
    idx.repertoire.black = [
      {
        opponentFirstMove: 'd4',
        stats: makeStat(10, 60, true, 20),
        responses: [],
      },
    ];
    idx.psychologyAndContext.afterWin = makeStat(30, 76, true);
    idx.psychologyAndContext.afterLoss = makeStat(12, 80, true);

    const plan = buildFallbackInvestigationPlan(idx);
    expect(plan.tracks.some((t) => t.title.includes('Nf3'))).toBe(false);
    expect(plan.tracks.some((t) => t.trackId === 'track_session_tilt')).toBe(false);

    const blackTrack = plan.tracks.find((t) => t.trackId === 'track_black_repertoire');
    expect(blackTrack).toBeDefined();
    expect(blackTrack!.evidenceFromIndex).toContain('60 % vs 78 % de moyenne (-18 pts)');
    expect(blackTrack!.title).toContain('-18 pts');
  });

  it('never selects any dimension whose scorePct >= overall average', () => {
    const idx = makeBaseMacroIndex(65, 50);
    idx.repertoire.black = [
      { opponentFirstMove: 'e4', stats: makeStat(15, 70, true), responses: [] },
    ];
    idx.repertoire.white = [
      { firstMove: 'e4', stats: makeStat(15, 65, true), replies: [] },
    ];
    idx.endgameMatrix = [
      { endgameType: 'rook_endgame', labelFr: 'Finales de Tours', stats: makeStat(10, 80, true) },
    ];
    idx.psychologyAndContext.afterLoss = makeStat(10, 65, true);
    idx.psychologyAndContext.lowTimeGames = makeStat(10, 75, true);

    const plan = buildFallbackInvestigationPlan(idx);
    expect(plan.tracks.map((t) => t.trackId)).toEqual([
      'track_recent_losses',
      'track_recent_games',
    ]);
  });

  it('marks tracks explicitly as échantillon réduit when zero statisticallyMeaningful leaks exist', () => {
    const idx = makeBaseMacroIndex(75, 10);
    idx.repertoire.black = [
      { opponentFirstMove: 'c4', stats: makeStat(5, 40, false), responses: [] },
    ];

    const plan = buildFallbackInvestigationPlan(idx);
    const smallTrack = plan.tracks.find((t) => t.trackId === 'track_black_repertoire');
    expect(smallTrack).toBeDefined();
    expect(smallTrack!.title).toContain('[échantillon réduit]');
    expect(smallTrack!.evidenceFromIndex).toContain('Échantillon réduit');
    expect(smallTrack!.evidenceFromIndex).toContain('40 % vs 75 % de moyenne (-35 pts)');
  });

  it('ranks multiple meaningful leaks below average and displays negative delta on each', () => {
    const idx = makeBaseMacroIndex(68, 80);
    idx.repertoire.black = [
      { opponentFirstMove: 'd4', stats: makeStat(14, 42.9, true), responses: [] },
    ];
    idx.endgameMatrix = [
      { endgameType: 'rook_endgame', labelFr: 'Finales de Tours', stats: makeStat(10, 40, true) },
    ];
    idx.gameStructure.castlingStats = [
      { castlingType: 'opposite_side', labelFr: 'Roques opposés', stats: makeStat(12, 41.7, true) },
    ];
    idx.psychologyAndContext.afterLoss = makeStat(16, 43.8, true);

    const plan = buildFallbackInvestigationPlan(idx);
    expect(plan.tracks).toHaveLength(4);
    for (const track of plan.tracks) {
      expect(track.evidenceFromIndex).toMatch(/-\d+(\.\d+)? pts/);
      expect(track.title).not.toContain('échantillon réduit');
    }
  });
});
