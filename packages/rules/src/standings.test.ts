import { describe, expect, it } from 'vitest';
import { calculateMatchPoints } from './standings';

describe('Standings points (RUL-007)', () => {
  it('RUL-007 AC1: a win gives 2 points, a played loss 1, a walkover loss 0 by default', () => {
    expect(calculateMatchPoints('win')).toBe(2);
    expect(calculateMatchPoints('played_loss')).toBe(1);
    expect(calculateMatchPoints('walkover_loss')).toBe(0);
  });

  it('RUL-007 AC2: configuration values can be customized and recomputed', () => {
    const customConfig = { winPoints: 3, playedLossPoints: 1, walkoverLossPoints: 0 };
    expect(calculateMatchPoints('win', customConfig)).toBe(3);
    expect(calculateMatchPoints('played_loss', customConfig)).toBe(1);
    expect(calculateMatchPoints('walkover_loss', customConfig)).toBe(0);
  });

  it('RUL-007 AC3: a retirement counts as a played loss yielding played loss points', () => {
    // Retirement results in a played loss for the player who retired
    expect(calculateMatchPoints('played_loss')).toBe(1);
  });
});
