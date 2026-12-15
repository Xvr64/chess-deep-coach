import Dexie, { type Table } from 'dexie';
import {
  ENGINE_VERSION,
  type AnalyzedGame,
  type Platform,
  type TimeClass,
} from '../contracts';

export interface CachedAnalyzedGameRecord {
  cacheKey: string;
  accountKey: string;
  platform: Platform;
  username: string;
  timeClass: TimeClass;
  gameId: string;
  engineVersion: string;
  analyzedAt: string;
  game: AnalyzedGame;
}

class ChessDeepCoachDB extends Dexie {
  analyzedGames!: Table<CachedAnalyzedGameRecord, string>;

  constructor() {
    super('ChessDeepCoachDB');
    this.version(1).stores({
      analyzedGames: 'cacheKey, accountKey, analyzedAt',
    });
  }
}

let dbInstance: ChessDeepCoachDB | null = null;

function getDb(): ChessDeepCoachDB | null {
  if (typeof indexedDB === 'undefined') {
    return null;
  }
  if (!dbInstance) {
    dbInstance = new ChessDeepCoachDB();
  }
  return dbInstance;
}

export function buildCacheKey(platform: Platform, gameId: string): string {
  return `${platform}:${gameId}:${ENGINE_VERSION}`;
}

export function buildAccountKey(
  platform: Platform,
  username: string,
  timeClass: TimeClass,
): string {
  return `${platform}:${username.trim().toLowerCase()}:${timeClass}`;
}

export async function getCachedGame(
  platform: Platform,
  gameId: string,
): Promise<AnalyzedGame | null> {
  const db = getDb();
  if (!db) return null;
  const record = await db.analyzedGames.get(buildCacheKey(platform, gameId));
  return record?.game ?? null;
}

export async function putCachedGame(
  username: string,
  game: AnalyzedGame,
): Promise<void> {
  const db = getDb();
  if (!db) return;
  await db.analyzedGames.put({
    cacheKey: buildCacheKey(game.platform, game.id),
    accountKey: buildAccountKey(game.platform, username, game.timeClass),
    platform: game.platform,
    username: username.trim().toLowerCase(),
    timeClass: game.timeClass,
    gameId: game.id,
    engineVersion: game.engineVersion,
    analyzedAt: game.analyzedAt,
    game,
  });
}

export async function countCachedGamesForAccount(
  platform: Platform,
  username: string,
  timeClass: TimeClass,
): Promise<number> {
  const db = getDb();
  if (!db || !username.trim()) return 0;
  return db.analyzedGames
    .where('accountKey')
    .equals(buildAccountKey(platform, username, timeClass))
    .count();
}

export async function clearAccountCache(
  platform: Platform,
  username: string,
  timeClass: TimeClass,
): Promise<number> {
  const db = getDb();
  if (!db || !username.trim()) return 0;
  return db.analyzedGames
    .where('accountKey')
    .equals(buildAccountKey(platform, username, timeClass))
    .delete();
}

export async function clearAllCache(): Promise<void> {
  const db = getDb();
  if (!db) return;
  await db.analyzedGames.clear();
}
