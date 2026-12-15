import { describe, expect, it } from 'vitest';
import {
  classifyMoveSeverity,
  computeWinLoss,
  cpToWhiteWinChance,
  evalToPlayerWinChance,
  evalToWhiteWinChance,
  isForcedMateTransition,
  normalizeUciScoreToWhite,
  toPlayerWinChance,
} from '../winProbability';

describe('winProbability metrics', () => {
  it('computes symmetric Lichess win probability around 0 cp', () => {
    expect(cpToWhiteWinChance(0)).toBeCloseTo(50, 5);
    const plus300 = cpToWhiteWinChance(300);
    const minus300 = cpToWhiteWinChance(-300);
    expect(plus300).toBeGreaterThan(70);
    expect(plus300 + minus300).toBeCloseTo(100, 5);
  });

  it('handles positive and negative mates cleanly', () => {
    expect(evalToWhiteWinChance({ cp: null, mate: 3 })).toBe(100);
    expect(evalToWhiteWinChance({ cp: null, mate: -2 })).toBe(0);
    expect(evalToPlayerWinChance({ cp: null, mate: -2 }, 'black')).toBe(100);
    expect(evalToPlayerWinChance({ cp: null, mate: 2 }, 'black')).toBe(0);
  });

  it('inverts perspective accurately for Black', () => {
    expect(toPlayerWinChance(75, 'white')).toBe(75);
    expect(toPlayerWinChance(75, 'black')).toBe(25);

    const lossWhite = computeWinLoss(
      { cp: 150, mate: null },
      { cp: -150, mate: null },
      'white',
    );
    expect(lossWhite.winLoss).toBeGreaterThan(25);

    const lossBlack = computeWinLoss(
      { cp: -150, mate: null },
      { cp: 150, mate: null },
      'black',
    );
    expect(lossBlack.winLoss).toBeCloseTo(lossWhite.winLoss, 2);
  });

  it('enforces exact severity thresholds', () => {
    expect(classifyMoveSeverity(5.99)).toBe('ok');
    expect(classifyMoveSeverity(6)).toBe('inaccuracy');
    expect(classifyMoveSeverity(11.99)).toBe('inaccuracy');
    expect(classifyMoveSeverity(12)).toBe('mistake');
    expect(classifyMoveSeverity(19.99)).toBe('mistake');
    expect(classifyMoveSeverity(20)).toBe('blunder');
  });

  it('normalizes UCI side-to-move scores to White perspective', () => {
    const whiteToMoveFen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1';
    const blackToMoveFen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';

    expect(normalizeUciScoreToWhite('cp', 120, whiteToMoveFen)).toEqual({
      cp: 120,
      mate: null,
    });
    expect(normalizeUciScoreToWhite('cp', 120, blackToMoveFen)).toEqual({
      cp: -120,
      mate: null,
    });
    expect(normalizeUciScoreToWhite('mate', 3, blackToMoveFen)).toEqual({
      cp: null,
      mate: -3,
    });
  });

  it('detects forced mate transitions (missed mate & allowed mate <= 5)', () => {
    // White missed mate in 3
    expect(
      isForcedMateTransition({ cp: null, mate: 3 }, { cp: 200, mate: null }, 'white'),
    ).toBe(true);

    // Black allowed mate in 2 (White had no mate, now White has mate in 2)
    expect(
      isForcedMateTransition({ cp: 30, mate: null }, { cp: null, mate: 2 }, 'black'),
    ).toBe(true);

    // Normal positional swing without mate transition
    expect(
      isForcedMateTransition({ cp: 50, mate: null }, { cp: -150, mate: null }, 'white'),
    ).toBe(false);
  });
});
