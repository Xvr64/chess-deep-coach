import type {
  IndexedGameRecord,
  InvestigationPlan,
  InvestigationQuery,
  NormalizedGame,
  TrackMatchSummary,
} from '../contracts';

function matchesQuery(
  r: IndexedGameRecord,
  q: InvestigationQuery,
): boolean {
  if (q.color && r.color !== q.color) return false;
  if (q.results && q.results.length > 0 && !q.results.includes(r.result)) {
    return false;
  }
  if (q.firstMovesPrefix && q.firstMovesPrefix.length > 0) {
    for (let i = 0; i < q.firstMovesPrefix.length; i++) {
      if (r.firstMovesSan[i] !== q.firstMovesPrefix[i]) return false;
    }
  }
  if (q.ecoPrefixes && q.ecoPrefixes.length > 0) {
    const eco = r.eco ?? '';
    if (!q.ecoPrefixes.some((prefix) => eco.startsWith(prefix))) return false;
  }
  if (q.openingNameContains) {
    const name = (r.openingName ?? '').toLowerCase();
    if (!name.includes(q.openingNameContains.toLowerCase())) return false;
  }
  if (q.earlyPositionFen) {
    const targetPrefix = q.earlyPositionFen.trim().split(/\s+/).slice(0, 4).join(' ');
    if (!r.earlyPositionFens.includes(targetPrefix)) return false;
  }
  if (q.minMoves !== undefined && r.totalMoves < q.minMoves) return false;
  if (q.maxMoves !== undefined && r.totalMoves > q.maxMoves) return false;
  if (
    q.terminations &&
    q.terminations.length > 0 &&
    !q.terminations.includes(r.termination)
  ) {
    return false;
  }
  if (
    q.endgameTypes &&
    q.endgameTypes.length > 0 &&
    !q.endgameTypes.includes(r.endgameType)
  ) {
    return false;
  }
  if (
    q.castlingTypes &&
    q.castlingTypes.length > 0 &&
    !q.castlingTypes.includes(r.castlingType)
  ) {
    return false;
  }
  if (q.ratingDiffBucket) {
    if (r.ratingDiff === null) return false;
    if (q.ratingDiffBucket === 'higher' && r.ratingDiff > -50) return false;
    if (
      q.ratingDiffBucket === 'similar' &&
      (r.ratingDiff <= -50 || r.ratingDiff >= 50)
    ) {
      return false;
    }
    if (q.ratingDiffBucket === 'lower' && r.ratingDiff < 50) return false;
  }
  if (q.sessionContext) {
    if (q.sessionContext === 'after_loss' && r.previousGameResult !== 'loss') {
      return false;
    }
    if (
      q.sessionContext === 'losing_streak' &&
      r.consecutiveLossesBefore < 2
    ) {
      return false;
    }
    if (q.sessionContext === 'late_session' && r.sessionIndex < 4) return false;
    if (q.sessionContext === 'fresh' && r.sessionIndex > 2) return false;
  }
  if (q.hadLowTime !== undefined && r.hadLowTime !== q.hadLowTime) {
    return false;
  }
  return true;
}

function sortRecords(
  list: IndexedGameRecord[],
  sortBy: InvestigationQuery['sortBy'],
): IndexedGameRecord[] {
  const copy = [...list];
  switch (sortBy) {
    case 'newest':
      return copy.sort((a, b) => b.timestamp - a.timestamp);
    case 'shortest':
      return copy.sort((a, b) => a.totalMoves - b.totalMoves);
    case 'longest':
      return copy.sort((a, b) => b.totalMoves - a.totalMoves);
    case 'biggest_upset':
      return copy.sort(
        (a, b) => (b.ratingDiff ?? -9999) - (a.ratingDiff ?? -9999),
      );
  }
}

function relaxQueryProgressively(
  records: IndexedGameRecord[],
  query: InvestigationQuery,
): { matched: IndexedGameRecord[]; relaxed: boolean } {
  const direct = records.filter((r) => matchesQuery(r, query));
  if (direct.length > 0) {
    return { matched: direct, relaxed: false };
  }

  // Progressively drop secondary constraints from least structural to broadest
  const relaxOrder: Array<keyof InvestigationQuery> = [
    'hadLowTime',
    'sessionContext',
    'ratingDiffBucket',
    'terminations',
    'minMoves',
    'maxMoves',
    'openingNameContains',
    'castlingTypes',
    'ecoPrefixes',
    'earlyPositionFen',
    'results',
  ];

  const current: InvestigationQuery = { ...query };
  for (const field of relaxOrder) {
    if (current[field] === undefined) continue;
    delete current[field];
    const attempt = records.filter((r) => matchesQuery(r, current));
    if (attempt.length > 0) {
      return { matched: attempt, relaxed: true };
    }
  }

  return {
    matched: sortRecords(records, 'newest').slice(0, query.limit),
    relaxed: true,
  };
}

export interface QueryExecutionOutput {
  selectedGames: NormalizedGame[];
  trackIdsByGameId: Map<string, string[]>;
  trackMatchSummaries: TrackMatchSummary[];
}

export function executeInvestigationPlan(
  records: IndexedGameRecord[],
  games: NormalizedGame[],
  plan: InvestigationPlan,
  options?: {
    maxEngineGames?: number;
    recentBaselineCount?: number;
  },
): QueryExecutionOutput {
  const maxEngineGames = options?.maxEngineGames ?? 90;
  const recentBaselineCount = options?.recentBaselineCount ?? 40;

  const gameById = new Map<string, NormalizedGame>();
  for (const g of games) {
    gameById.set(g.id, g);
  }

  const trackIdsByGameId = new Map<string, string[]>();
  const trackMatches = new Map<
    string,
    { matchedIds: string[]; relaxed: boolean }
  >();

  for (const track of plan.tracks) {
    const { matched, relaxed } = relaxQueryProgressively(records, track.query);
    const sorted = sortRecords(matched, track.query.sortBy).slice(
      0,
      track.query.limit,
    );
    const ids = sorted.map((r) => r.gameId);
    trackMatches.set(track.trackId, { matchedIds: ids, relaxed });

    for (const id of ids) {
      const existing = trackIdsByGameId.get(id) ?? [];
      if (!existing.includes(track.trackId)) {
        existing.push(track.trackId);
        trackIdsByGameId.set(id, existing);
      }
    }
  }

  let selectedGames: NormalizedGame[];
  const selectedIds = new Set<string>();

  if (games.length <= 100) {
    // Full engine coverage when total games <= 100
    selectedGames = [...games];
    for (const g of selectedGames) {
      selectedIds.add(g.id);
    }
  } else {
    selectedGames = [];
    // First add all games claimed by investigation tracks (round-robin across tracks for balanced coverage)
    const maxTrackLen = Math.max(
      0,
      ...Array.from(trackMatches.values()).map((v) => v.matchedIds.length),
    );
    for (let idx = 0; idx < maxTrackLen; idx++) {
      for (const track of plan.tracks) {
        if (selectedGames.length >= maxEngineGames) break;
        const id = trackMatches.get(track.trackId)?.matchedIds[idx];
        if (!id || selectedIds.has(id)) continue;
        const g = gameById.get(id);
        if (g) {
          selectedGames.push(g);
          selectedIds.add(id);
        }
      }
    }

    // Fill with up to recentBaselineCount newest games up to maxEngineGames
    const newestRecords = sortRecords(records, 'newest');
    let baselineAdded = 0;
    for (const r of newestRecords) {
      if (selectedGames.length >= maxEngineGames) break;
      if (baselineAdded >= recentBaselineCount) break;
      if (selectedIds.has(r.gameId)) continue;
      const g = gameById.get(r.gameId);
      if (g) {
        selectedGames.push(g);
        selectedIds.add(r.gameId);
        baselineAdded++;
      }
    }
  }

  const trackMatchSummaries: TrackMatchSummary[] = plan.tracks.map((track) => {
    const info = trackMatches.get(track.trackId);
    const matchedIds = info?.matchedIds ?? [];
    const analyzedCount = matchedIds.filter((id) => selectedIds.has(id)).length;
    return {
      trackId: track.trackId,
      matchedCount: matchedIds.length,
      relaxed: info?.relaxed ?? false,
      analyzedCount,
    };
  });

  return {
    selectedGames,
    trackIdsByGameId,
    trackMatchSummaries,
  };
}
