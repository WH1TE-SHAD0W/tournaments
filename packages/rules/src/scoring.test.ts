import { describe, expect, it } from 'vitest';
import { isSetFinished } from './index';

describe('isSetFinished (#131)', () => {
  it('RUL-001 AC1: marks sets finished when a player reaches at least 11 with a 2-point lead', () => {
    expect(isSetFinished(11, 7)).toBe(true);
    expect(isSetFinished(11, 9)).toBe(true);
    expect(isSetFinished(12, 10)).toBe(true);
    expect(isSetFinished(15, 13)).toBe(true);
    expect(isSetFinished(11, 0)).toBe(true);

    // Symmetric when player 2 leads
    expect(isSetFinished(7, 11)).toBe(true);
    expect(isSetFinished(9, 11)).toBe(true);
    expect(isSetFinished(10, 12)).toBe(true);
    expect(isSetFinished(13, 15)).toBe(true);
    expect(isSetFinished(0, 11)).toBe(true);
  });

  it('RUL-001 AC1: marks sets unfinished when below 11 or lead is less than 2', () => {
    expect(isSetFinished(11, 10)).toBe(false);
    expect(isSetFinished(10, 11)).toBe(false);
    expect(isSetFinished(10, 8)).toBe(false);
    expect(isSetFinished(8, 10)).toBe(false);
    expect(isSetFinished(0, 0)).toBe(false);
    expect(isSetFinished(10, 10)).toBe(false);
    expect(isSetFinished(14, 13)).toBe(false);
    expect(isSetFinished(14, 14)).toBe(false);
  });

  it('RUL-001 AC1: rejects negative, non-integer, and non-finite inputs as unfinished', () => {
    expect(isSetFinished(-1, 11)).toBe(false);
    expect(isSetFinished(11, -1)).toBe(false);
    expect(isSetFinished(-5, -1)).toBe(false);
    expect(isSetFinished(11.5, 9)).toBe(false);
    expect(isSetFinished(Number.NaN, 11)).toBe(false);
    expect(isSetFinished(Number.POSITIVE_INFINITY, 0)).toBe(false);
  });
});
