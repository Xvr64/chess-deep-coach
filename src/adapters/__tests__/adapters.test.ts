import { describe, expect, it } from 'vitest';
import {
  computeTimeSpent,
  extractOpeningFromHeaders,
  extractSequentialPgnClocks,
  filterValidGames,
  parseClockTag,
  parseTimeControl,
} from '../normalizer';
import { getLichessQueryConfig, parseLichessNdjsonGame, type LichessRawGame } from '../lichess';
import {
  getChesscomScopeConfig,
  isArchiveWithinThreeMonths,
  parseChesscomGame,
  type ChesscomRawGame,
} from '../chesscom';

const SAMPLE_CHESSCOM_PGN = `[Event "Live Chess"]
[Site "Chess.com"]
[Date "2026.10.14"]
[White "TestPlayer"]
[Black "Opponent42"]
[Result "1-0"]
[ECO "C50"]
[ECOUrl "https://www.chess.com/openings/Italian-Game-Giuoco-Pianissimo-4.d3"]
[TimeControl "180+2"]
[Termination "TestPlayer won by resignation"]

1. e4 {[%clk 0:03:00]} e5 {[%clk 0:02:59.5]}
2. Nf3 {[%clk 0:02:58.2]} Nc6 {[%clk 0:02:57.0]}
3. Bc4 {[%clk 0:02:56.4]} Bc5 {[%clk 0:02:55.1]}
4. d3 {[%clk 0:02:54.0]} Nf6 {[%clk 0:02:53.5]}
5. Nc3 {[%clk 0:02:50.0]} d6 {[%clk 0:02:49.0]}
6. Bg5 {[%clk 0:02:45.5]} 1-0`;

const SHORT_CHESSCOM_PGN = `[Event "Live Chess"]
[Site "Chess.com"]
[White "TestPlayer"]
[Black "Opponent42"]
[Result "1-0"]
[TimeControl "180"]

1. e4 {[%clk 0:03:00]} e5 {[%clk 0:03:00]}
2. Nf3 {[%clk 0:02:59]} Nc6 {[%clk 0:02:58]} 1-0`;

describe('normalizer utilities', () => {
  it('parses [%clk] tags with hours, minutes, and fractional seconds', () => {
    expect(parseClockTag('[%clk 0:09:58.4]')).toBe(598.4);
    expect(parseClockTag('[%clk 1:02:03]')).toBe(3723);
    expect(parseClockTag('[%clk 03:15]')).toBe(195);
    expect(parseClockTag('no clock here')).toBeNull();
  });

  it('extracts sequential PGN clocks and skips variations', () => {
    const pgn = `
[Event "Test"]
1. e4 {[%clk 0:03:00]} (1. d4 {[%clk 0:02:59]}) e5 {[%clk 0:02:58.5]}
2. Nf3 {[%clk 0:02:57]} Nc6 {[%clk 0:02:56]} 1-0`;
    expect(extractSequentialPgnClocks(pgn)).toEqual([180, 178.5, 177, 176]);
  });

  it('parses time controls and computes time spent with increment', () => {
    expect(parseTimeControl('180+2')).toEqual({ initialTimeSec: 180, incrementSec: 2 });
    expect(parseTimeControl('600')).toEqual({ initialTimeSec: 600, incrementSec: 0 });
    expect(computeTimeSpent(180, 178.2, 2)).toBe(3.8);
    expect(computeTimeSpent(10, 11.5, 2)).toBe(0.5);
  });

  it('extracts ECO and opening name from PGN headers', () => {
    expect(
      extractOpeningFromHeaders({
        ECO: 'C50',
        ECOUrl: 'https://www.chess.com/openings/Italian-Game-Giuoco-Pianissimo-4.d3',
      }),
    ).toEqual({
      eco: 'C50',
      openingName: 'Italian Game Giuoco Pianissimo 4.d3',
    });
  });
});

describe('Chess.com adapter', () => {
  it('normalizes valid standard chess games with sequential clocks and opening', () => {
    const raw: ChesscomRawGame = {
      url: 'https://www.chess.com/game/live/123456789',
      pgn: SAMPLE_CHESSCOM_PGN,
      time_control: '180+2',
      end_time: 1760400000,
      time_class: 'blitz',
      rules: 'chess',
      white: { username: 'TestPlayer', rating: 1520, result: 'win' },
      black: { username: 'Opponent42', rating: 1510, result: 'resigned' },
    };

    const parsed = parseChesscomGame(raw, 'testplayer', 'blitz');
    expect(parsed).not.toBeNull();
    expect(parsed?.id).toBe('123456789');
    expect(parsed?.playerColor).toBe('white');
    expect(parsed?.result).toBe('win');
    expect(parsed?.eco).toBe('C50');
    expect(parsed?.moves).toHaveLength(11);
    expect(parsed?.moves[0]?.clockRemainingSec).toBe(180);
    expect(parsed?.moves[2]?.clockRemainingSec).toBe(178.2);
    expect(parsed?.moves[2]?.timeSpentSec).toBe(3.8);
    expect(parsed?.hasPrecomputedEvals).toBe(false);
  });

  it('filters out variants, mismatched time classes, and games < 10 plies', () => {
    const chess960: ChesscomRawGame = {
      url: 'https://www.chess.com/game/live/111',
      pgn: SAMPLE_CHESSCOM_PGN,
      time_control: '180+2',
      time_class: 'blitz',
      rules: 'chess960',
      white: { username: 'TestPlayer', rating: 1500, result: 'win' },
      black: { username: 'Opponent42', rating: 1500, result: 'resigned' },
    };
    expect(parseChesscomGame(chess960, 'TestPlayer', 'blitz')).toBeNull();

    const wrongSpeed: ChesscomRawGame = {
      ...chess960,
      rules: 'chess',
      time_class: 'rapid',
    };
    expect(parseChesscomGame(wrongSpeed, 'TestPlayer', 'blitz')).toBeNull();

    const aborted: ChesscomRawGame = {
      ...chess960,
      rules: 'chess',
      pgn: SHORT_CHESSCOM_PGN,
    };
    expect(parseChesscomGame(aborted, 'TestPlayer', 'blitz')).toBeNull();
  });
});

describe('Lichess adapter', () => {
  it('parses NDJSON game with server analysis, centisecond clocks, and opening', () => {
    const moves = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6', 'd4', 'exd4', 'cxd4', 'Bb4+'];
    const raw: LichessRawGame = {
      id: 'abcd1234',
      variant: 'standard',
      speed: 'rapid',
      createdAt: 1760400000000,
      status: 'resign',
      winner: 'black',
      moves: moves.join(' '),
      clocks: [60000, 60000, 59500, 59000, 58800, 58200, 57000, 56800, 55000, 54000, 53500, 52000],
      analysis: [
        { eval: 20 },
        { eval: 22 },
        { eval: 25 },
        { eval: 24 },
        { eval: 20 },
        { eval: 18 },
        { eval: 15 },
        { eval: 19 },
        { eval: 10 },
        { eval: 14 },
        { eval: -5, best: 'e4d5', variation: 'e4d5 Nf6' },
        { eval: -12 },
      ],
      opening: { eco: 'C53', name: 'Italian Game: Classical Variation' },
      clock: { initial: 600, increment: 0 },
      players: {
        white: { user: { name: 'WhiteUser' }, rating: 1710 },
        black: { user: { name: 'BlackHero' }, rating: 1725 },
      },
    };

    const parsed = parseLichessNdjsonGame(raw, 'blackhero', 'rapid');
    expect(parsed).not.toBeNull();
    expect(parsed?.playerColor).toBe('black');
    expect(parsed?.result).toBe('win');
    expect(parsed?.hasPrecomputedEvals).toBe(true);
    expect(parsed?.eco).toBe('C53');
    expect(parsed?.moves).toHaveLength(12);
    expect(parsed?.moves[0]?.clockRemainingSec).toBe(600);
    expect(parsed?.moves[3]?.timeSpentSec).toBe(10);
    expect(parsed?.moves[10]?.precomputedEvalAfter?.cp).toBe(-5);
    expect(parsed?.moves[10]?.precomputedEvalAfter?.bestUci).toBe('e4d5');
  });

  it('rejects non-standard variants and games under 10 half-moves', () => {
    const raw: LichessRawGame = {
      id: 'bad123',
      variant: 'chess960',
      speed: 'blitz',
      moves: 'e4 e5 Nf3 Nc6 Bc4 Bc5 d3 Nf6 Nc3 d6',
      players: {
        white: { user: { name: 'Tester' } },
        black: { user: { name: 'Other' } },
      },
    };
    expect(parseLichessNdjsonGame(raw, 'Tester', 'blitz')).toBeNull();

    const shortRaw: LichessRawGame = {
      ...raw,
      variant: 'standard',
      moves: 'e4 e5 Nf3 Nc6',
    };
    expect(parseLichessNdjsonGame(shortRaw, 'Tester', 'blitz')).toBeNull();

    expect(filterValidGames([], 'blitz', 50)).toEqual([]);
  });

  it('computes Lichess and Chess.com multi-period scope configs accurately', () => {
    const now = Date.UTC(2026, 11, 15, 12, 0, 0); // 2026-12-15
    expect(getLichessQueryConfig('last_50')).toEqual({ fetchMax: 65, cap: 50, sinceMs: null });
    expect(getLichessQueryConfig('last_100')).toEqual({ fetchMax: 120, cap: 100, sinceMs: null });
    const l3m = getLichessQueryConfig('last_3_months', undefined, now);
    expect(l3m.fetchMax).toBe(1500);
    expect(l3m.sinceMs).toBe(now - 90 * 24 * 60 * 60 * 1000);
    expect(getLichessQueryConfig('all_time').fetchMax).toBe(2000);

    const c3m = getChesscomScopeConfig('last_3_months', undefined, now);
    expect(c3m.maxArchives).toBe(4);
    expect(c3m.cutoffMs).toBe(now - 90 * 24 * 60 * 60 * 1000);
    expect(isArchiveWithinThreeMonths('2026', '10', now)).toBe(true);
    expect(isArchiveWithinThreeMonths('2026', '07', now)).toBe(false);
  });
});
