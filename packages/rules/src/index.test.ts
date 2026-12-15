import { describe, it, expect } from 'vitest';
import * as rules from './index';
import { createSeededRng } from './rng';
import { createMatchScoreState } from './matchState';

describe('PLT-009 AC1: @tournaments/rules Vitest setup', () => {
  it('PLT-009 AC1: runs tests in packages/rules', () => {
    expect(rules).toBeDefined();
  });
});

describe('RUL-006 AC1: Seeded Random Number Generator for draws', () => {
  it('RUL-006 AC1: produces a deterministic sequence for a given seed', () => {
    const rng1 = createSeededRng(12345);
    const rng2 = createSeededRng(12345);

    const seq1 = [rng1.next(), rng1.next(), rng1.next(), rng1.next(), rng1.next()];
    const seq2 = [rng2.next(), rng2.next(), rng2.next(), rng2.next(), rng2.next()];

    expect(seq1).toEqual(seq2);
  });

  it('RUL-006 AC1: produces different sequences for different seeds', () => {
    const rng1 = createSeededRng(12345);
    const rng2 = createSeededRng(54321);

    const seq1 = [rng1.next(), rng1.next(), rng1.next()];
    const seq2 = [rng2.next(), rng2.next(), rng2.next()];

    expect(seq1).not.toEqual(seq2);
  });

  it('RUL-006 AC1: produces values strictly in [0, 1)', () => {
    const rng = createSeededRng(42);
    for (let i = 0; i < 1000; i++) {
      const val = rng.next();
      expect(val).toBeGreaterThanOrEqual(0);
      expect(val).toBeLessThan(1);
    }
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

    expect(() => createMatchScoreState(4 as never, 1)).toThrow();
  });

  it('RUL-002 AC1: stores the first server of the match, tracks current set index and points', () => {
    const state = createMatchScoreState(5, 2);
    expect(state.firstServer).toBe(2);
    expect(state.setIndex).toBe(0);
    expect(state.player1CurrentPoints).toBe(0);
    expect(state.player2CurrentPoints).toBe(0);
    expect(state.sets).toEqual([]);

    expect(() => createMatchScoreState(5, 3 as never)).toThrow();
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
