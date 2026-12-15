export * from './normalizer';
export * from './lichess';
export * from './chesscom';

import type { FetchGamesRequest, NormalizedGame } from '../contracts';
import { fetchChesscomGames } from './chesscom';
import { fetchLichessGames } from './lichess';

export async function fetchNormalizedGames(
  req: FetchGamesRequest,
): Promise<NormalizedGame[]> {
  if (req.platform === 'lichess') {
    return fetchLichessGames(req);
  }
  return fetchChesscomGames(req);
}
