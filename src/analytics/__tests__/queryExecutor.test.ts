import { describe, expect, it } from 'vitest';
import type { IndexedGameRecord, InvestigationPlan, NormalizedGame } from '../../contracts';
import { executeInvestigationPlan } from '../queryExecutor';

function makeRecord(overrides: Partial<IndexedGameRecord> & { gameId: string }): IndexedGameRecord {
  return {
    url: `https://lichess.org/${overrides.gameId}`,
    timestamp: 1700000000000,
    color: 'black',
    result: 'loss',
    playerRating: 1600,
    opponentRating: 1600,
    ratingDiff: 0,
    eco: 'D37',
    openingName: 'Queen Gambit Declined',
    firstMovesSan: ['d4', 'Nf6', 'c4', 'e6'],
    earlyPositionFens: [],
    totalMoves: 32,
    termination: 'resignation',
    castlingType: 'same_side',
    reachedEndgame: false,
    endgameType: 'none',
    finalClockSec: 45,
    pctTimeRemainingAtEnd: 25,
    hadLowTime: false,
    sessionIndex: 1,
    previousGameResult: null,
    consecutiveLossesBefore: 0,
    ...overrides,
  };
}

function makeNormGame(id: string): NormalizedGame {
  return {
    id,
    platform: 'lichess',
    url: `https://lichess.org/${id}`,
    playedAt: '2026-12-01T10:00:00Z',
    timeClass: 'blitz',
    initialTimeSec: 180,
    incrementSec: 0,
    playerColor: 'black',
    playerRating: 1600,
    opponentRating: 1600,
    opponentUsername: 'Opp',
    result: 'loss',
    termination: 'resign',
    eco: 'D37',
    openingName: 'QGD',
    pgn: '',
    moves: [],
    hasPrecomputedEvals: false,
  };
}

describe('queryExecutor', () => {
  it('filters records accurately, relaxes empty secondary filters, and respects engine budget on >100 games', () => {
    const records: IndexedGameRecord[] = [];
    const games: NormalizedGame[] = [];

    for (let i = 1; i <= 130; i++) {
      const id = `g${i}`;
      games.push(makeNormGame(id));
      records.push(
        makeRecord({
          gameId: id,
          timestamp: 1700000000000 + i * 60000,
          color: i <= 20 ? 'black' : 'white',
          firstMovesSan: i <= 20 ? ['d4', 'Nf6'] : ['e4', 'e5'],
          endgameType: i >= 21 && i <= 35 ? 'rook_endgame' : 'none',
          reachedEndgame: i >= 21 && i <= 35,
          hadLowTime: i <= 5,
        }),
      );
    }

    const plan: InvestigationPlan = {
      initialObservations: ['Obs 1', 'Obs 2'],
      planSource: 'ai',
      tracks: [
        {
          trackId: 't1',
          title: 'Black vs 1.d4',
          hypothesis: 'Check d4 losses',
          evidenceFromIndex: '20 games',
          query: {
            color: 'black',
            firstMovesPrefix: ['d4'],
            results: ['loss'],
            sortBy: 'newest',
            limit: 10,
          },
        },
        {
          trackId: 't2',
          title: 'Rook endgames with impossible filter that relaxes',
          hypothesis: 'Check rook endgames',
          evidenceFromIndex: '15 games',
          query: {
            color: 'white',
            endgameTypes: ['rook_endgame'],
            hadLowTime: true, // 0 white games have hadLowTime: true -> should relax gracefully!
            sortBy: 'newest',
            limit: 8,
          },
        },
      ],
    };

    const res = executeInvestigationPlan(records, games, plan, {
      maxEngineGames: 50,
      recentBaselineCount: 30,
    });

    expect(res.selectedGames.length).toBeLessThanOrEqual(50);
    // Track 1 matched 10 games directly without relaxation
    const sum1 = res.trackMatchSummaries.find((s) => s.trackId === 't1')!;
    expect(sum1.matchedCount).toBe(10);
    expect(sum1.relaxed).toBe(false);
    expect(sum1.analyzedCount).toBe(10);

    // Track 2 relaxed hadLowTime and still matched 8 rook endgames
    const sum2 = res.trackMatchSummaries.find((s) => s.trackId === 't2')!;
    expect(sum2.relaxed).toBe(true);
    expect(sum2.matchedCount).toBe(8);
    expect(sum2.analyzedCount).toBe(8);

    // Total includes track games (18) + recent baseline (30) = 48 <= 50
    expect(res.selectedGames.length).toBe(48);
  });

  it('analyzes 100% of games when total games <= 100', () => {
    const records = [makeRecord({ gameId: 'a1' }), makeRecord({ gameId: 'a2' })];
    const games = [makeNormGame('a1'), makeNormGame('a2')];
    const plan: InvestigationPlan = {
      initialObservations: ['Obs 1', 'Obs 2'],
      planSource: 'deterministic_fallback',
      tracks: [
        {
          trackId: 't1',
          title: 'Track 1',
          hypothesis: 'Hyp',
          evidenceFromIndex: 'Ev',
          query: { sortBy: 'newest', limit: 5 },
        },
        {
          trackId: 't2',
          title: 'Track 2',
          hypothesis: 'Hyp',
          evidenceFromIndex: 'Ev',
          query: { sortBy: 'shortest', limit: 5 },
        },
      ],
    };
    const res = executeInvestigationPlan(records, games, plan);
    expect(res.selectedGames).toHaveLength(2);
  });

  it('filters by ecoPrefixes, openingNameContains, earlyPositionFen (4-field), and move range', () => {
    const fen4 = 'rnbqkb1r/pppp1ppp/5n2/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq -';
    const records: IndexedGameRecord[] = [
      makeRecord({
        gameId: 'f1',
        eco: 'C65',
        openingName: 'Ruy Lopez: Berlin Defense',
        earlyPositionFens: [fen4],
        totalMoves: 28,
      }),
      makeRecord({
        gameId: 'f2',
        eco: 'B90',
        openingName: 'Sicilian Defense: Najdorf',
        earlyPositionFens: ['other/fen/here/1'],
        totalMoves: 45,
      }),
      makeRecord({
        gameId: 'f3',
        eco: 'C60',
        openingName: 'Ruy Lopez: Cozio',
        earlyPositionFens: [fen4],
        totalMoves: 15,
      }),
    ];
    const games = records.map((r) => makeNormGame(r.gameId));
    const plan: InvestigationPlan = {
      initialObservations: ['Obs 1', 'Obs 2'],
      planSource: 'ai',
      tracks: [
        {
          trackId: 't_eco',
          title: 'Berlin C65',
          hypothesis: 'Check C65 Berlin',
          evidenceFromIndex: 'Ev',
          query: {
            ecoPrefixes: ['C6'],
            openingNameContains: 'BERLIN',
            earlyPositionFen: `${fen4} 2 4`,
            minMoves: 20,
            maxMoves: 35,
            sortBy: 'newest',
            limit: 5,
          },
        },
        {
          trackId: 't_all',
          title: 'All',
          hypothesis: 'Check all',
          evidenceFromIndex: 'Ev',
          query: { sortBy: 'newest', limit: 5 },
        },
      ],
    };

    const res = executeInvestigationPlan(records, games, plan);
    const sum = res.trackMatchSummaries.find((s) => s.trackId === 't_eco')!;
    expect(sum.relaxed).toBe(false);
    expect(sum.matchedCount).toBe(1);
    expect(res.trackIdsByGameId.get('f1')).toContain('t_eco');
    expect(res.trackIdsByGameId.get('f3') ?? []).not.toContain('t_eco');
  });

  it('filters by ratingDiffBucket, sessionContext, castlingTypes, and terminations', () => {
    const records: IndexedGameRecord[] = [
      makeRecord({
        gameId: 's1',
        ratingDiff: -120,
        previousGameResult: 'loss',
        consecutiveLossesBefore: 2,
        sessionIndex: 5,
        castlingType: 'opposite_side',
        termination: 'timeout',
      }),
      makeRecord({
        gameId: 's2',
        ratingDiff: 10,
        previousGameResult: 'win',
        consecutiveLossesBefore: 0,
        sessionIndex: 1,
        castlingType: 'same_side',
        termination: 'checkmate',
      }),
      makeRecord({
        gameId: 's3',
        ratingDiff: 90,
        previousGameResult: 'loss',
        consecutiveLossesBefore: 1,
        sessionIndex: 2,
        castlingType: 'player_uncastled',
        termination: 'resignation',
      }),
    ];
    const games = records.map((r) => makeNormGame(r.gameId));
    const plan: InvestigationPlan = {
      initialObservations: ['Obs 1', 'Obs 2'],
      planSource: 'ai',
      tracks: [
        {
          trackId: 't_higher_streak',
          title: 'Higher + streak',
          hypothesis: 'Check tilt',
          evidenceFromIndex: 'Ev',
          query: {
            ratingDiffBucket: 'higher',
            sessionContext: 'losing_streak',
            castlingTypes: ['opposite_side'],
            terminations: ['timeout'],
            sortBy: 'newest',
            limit: 5,
          },
        },
        {
          trackId: 't_fresh_similar',
          title: 'Fresh + similar',
          hypothesis: 'Check fresh',
          evidenceFromIndex: 'Ev',
          query: {
            ratingDiffBucket: 'similar',
            sessionContext: 'fresh',
            sortBy: 'newest',
            limit: 5,
          },
        },
        {
          trackId: 't_lower_afterloss',
          title: 'Lower + after loss',
          hypothesis: 'Check upset',
          evidenceFromIndex: 'Ev',
          query: {
            ratingDiffBucket: 'lower',
            sessionContext: 'after_loss',
            sortBy: 'newest',
            limit: 5,
          },
        },
      ],
    };

    const res = executeInvestigationPlan(records, games, plan);
    expect(res.trackIdsByGameId.get('s1')).toEqual(['t_higher_streak']);
    expect(res.trackIdsByGameId.get('s2')).toEqual(['t_fresh_similar']);
    expect(res.trackIdsByGameId.get('s3')).toEqual(['t_lower_afterloss']);
  });

  it('sorts matched records by newest, shortest, longest, and biggest_upset', () => {
    const records: IndexedGameRecord[] = [
      makeRecord({ gameId: 'u1', timestamp: 1000, totalMoves: 40, ratingDiff: 10 }),
      makeRecord({ gameId: 'u2', timestamp: 3000, totalMoves: 15, ratingDiff: -80 }),
      makeRecord({ gameId: 'u3', timestamp: 2000, totalMoves: 60, ratingDiff: 250 }),
    ];
    // Add 100 filler records so total > 100 and selectedGames ordering reflects sortBy round-robin
    const fillerRecords = Array.from({ length: 100 }, (_, i) =>
      makeRecord({
        gameId: `fill_${i}`,
        color: 'white',
        timestamp: 500 + i,
        totalMoves: 30,
        ratingDiff: 0,
      }),
    );
    const allRecords = [...records, ...fillerRecords];
    const allGames = allRecords.map((r) => makeNormGame(r.gameId));

    const makeSingleTrackPlan = (
      sortBy: InvestigationPlan['tracks'][number]['query']['sortBy'],
    ): InvestigationPlan => ({
      initialObservations: ['Obs 1', 'Obs 2'],
      planSource: 'ai',
      tracks: [
        {
          trackId: 't_sort',
          title: 'Sort test',
          hypothesis: 'Check ordering',
          evidenceFromIndex: 'Ev',
          query: { color: 'black', sortBy, limit: 5 },
        },
        {
          trackId: 't_pad',
          title: 'Pad',
          hypothesis: 'Pad',
          evidenceFromIndex: 'Ev',
          query: { color: 'black', sortBy, limit: 5 },
        },
      ],
    });

    const newest = executeInvestigationPlan(allRecords, allGames, makeSingleTrackPlan('newest'), {
      maxEngineGames: 3,
      recentBaselineCount: 0,
    });
    expect(newest.selectedGames.map((g) => g.id)).toEqual(['u2', 'u3', 'u1']);

    const shortest = executeInvestigationPlan(allRecords, allGames, makeSingleTrackPlan('shortest'), {
      maxEngineGames: 3,
      recentBaselineCount: 0,
    });
    expect(shortest.selectedGames.map((g) => g.id)).toEqual(['u2', 'u1', 'u3']);

    const longest = executeInvestigationPlan(allRecords, allGames, makeSingleTrackPlan('longest'), {
      maxEngineGames: 3,
      recentBaselineCount: 0,
    });
    expect(longest.selectedGames.map((g) => g.id)).toEqual(['u3', 'u1', 'u2']);

    const upset = executeInvestigationPlan(allRecords, allGames, makeSingleTrackPlan('biggest_upset'), {
      maxEngineGames: 3,
      recentBaselineCount: 0,
    });
    expect(upset.selectedGames.map((g) => g.id)).toEqual(['u3', 'u1', 'u2']);
  });

  it('uses round-robin across tracks under tight maxEngineGames and falls back to newest when all filters fail', () => {
    const records: IndexedGameRecord[] = Array.from({ length: 120 }, (_, i) =>
      makeRecord({
        gameId: `g${i + 1}`,
        timestamp: 1700000000000 + i * 1000,
        color: i < 60 ? 'white' : 'black',
      }),
    );
    const games = records.map((r) => makeNormGame(r.gameId));
    const plan: InvestigationPlan = {
      initialObservations: ['Obs 1', 'Obs 2'],
      planSource: 'ai',
      tracks: [
        {
          trackId: 't_w',
          title: 'White track',
          hypothesis: 'White',
          evidenceFromIndex: 'Ev',
          query: { color: 'white', sortBy: 'newest', limit: 5 },
        },
        {
          trackId: 't_impossible',
          title: 'Impossible track',
          hypothesis: 'Relax all the way',
          evidenceFromIndex: 'Ev',
          query: {
            color: 'black',
            firstMovesPrefix: ['h4', 'h5'],
            results: ['win'],
            sortBy: 'newest',
            limit: 5,
          },
        },
      ],
    };

    const res = executeInvestigationPlan(records, games, plan, {
      maxEngineGames: 4,
      recentBaselineCount: 0,
    });
    expect(res.selectedGames).toHaveLength(4);
    const impossibleSummary = res.trackMatchSummaries.find((s) => s.trackId === 't_impossible')!;
    expect(impossibleSummary.relaxed).toBe(true);
    expect(impossibleSummary.matchedCount).toBe(5);
    expect(impossibleSummary.analyzedCount).toBe(2);
    const whiteSummary = res.trackMatchSummaries.find((s) => s.trackId === 't_w')!;
    expect(whiteSummary.analyzedCount).toBe(2);
  });
});
