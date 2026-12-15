import { describe, it, expect } from 'vitest';
import * as rules from './index';
import { createDeterministicRng } from './index';
import { createMatchScoreState } from './matchState';

describe('PLT-009 AC1: @tournaments/rules Vitest setup', () => {
  it('PLT-009 AC1: runs tests in packages/rules', () => {
    expect(rules).toBeDefined();
  });
});

describe('Rng and rules setup', () => {
  it('generates numbers in [0, 1)', () => {
    const rng = createDeterministicRng(123);
    for (let i = 0; i < 100; i++) {
      const val = rng.next();
      expect(val).toBeGreaterThanOrEqual(0);
      expect(val).toBeLessThan(1);
    }
  });

  it('is repeatable with same seed', () => {
    const rng1 = createDeterministicRng(999);
    const rng2 = createDeterministicRng(999);
    expect(rng1.next()).toBe(rng2.next());
    expect(rng1.next()).toBe(rng2.next());
  });
});

describe('Match Score State (#109)', () => {
  it('RUL-001 AC2: supports best of 3, 5, or 7', () => {
    const state3 = createMatchScoreState(3, 1);
    expect(state3.bestOf).toBe(3);

    const state5 = createMatchScoreState(5, 1);
    expect(state5.bestOf).toBe(5);

    const state7 = createMatchScoreState(7, 2);
    expect(state7.bestOf).toBe(7);

    expect(() => createMatchScoreState(4 as any, 1)).toThrow();
  });

  it('RUL-002 AC1: stores the first server of the match, tracks current set index and points', () => {
    const state = createMatchScoreState(5, 2);
    expect(state.firstServer).toBe(2);
    expect(state.setIndex).toBe(0);
    expect(state.player1CurrentPoints).toBe(0);
    expect(state.player2CurrentPoints).toBe(0);
    expect(state.sets).toEqual([]);

    expect(() => createMatchScoreState(5, 3 as any)).toThrow();
  });

  it('LIV-001 AC1: provides a serialisable LiveMatchState-compatible score state structure', () => {
    const state = createMatchScoreState(5, 1);
    const serialized = JSON.stringify(state);
    const deserialized = JSON.parse(serialized);

    expect(deserialized).toEqual({
      bestOf: 5,
      sets: [],
      player1CurrentPoints: 0,
      player2CurrentPoints: 0,
      firstServer: 1,
      setIndex: 0,
    });
  });
});
