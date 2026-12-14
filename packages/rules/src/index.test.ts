import { describe, it, expect } from 'vitest';
import * as rules from './index';
import { createDeterministicRng } from './index';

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
