export * from './normalizer';
export * from './lichess';
export * from './chesscom';

import type { AnalysisScope, FetchGamesRequest, NormalizedGame } from '../contracts';
import { fetchChesscomGames } from './chesscom';
import { fetchLichessGames } from './lichess';

export function getScopeLabel(scope: AnalysisScope): string {
  switch (scope) {
    case 'last_50':
      return '50 dernières parties';
    case 'last_100':
      return '100 dernières parties';
    case 'last_3_months':
      return '3 derniers mois';
    case 'all_time':
      return 'All-time';
  }
}

export async function fetchNormalizedGames(
  req: FetchGamesRequest,
): Promise<NormalizedGame[]> {
  if (req.platform === 'lichess') {
    return fetchLichessGames(req);
  }
  return fetchChesscomGames(req);
}
