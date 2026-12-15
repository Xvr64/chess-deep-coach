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
});
