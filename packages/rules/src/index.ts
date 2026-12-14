/**
 * Rng interface for injected randomness (ADR 0005).
 * Pure functions in packages/rules take an implementation of this interface
 * instead of calling Math.random().
 */
export interface Rng {
  /** Returns a pseudo-random number in the range [0, 1). */
  next(): number;
}

/**
 * Creates a simple deterministic pseudo-random number generator (e.g. Linear Congruential Generator)
 * useful for tests or predictable seeding.
 */
export function createDeterministicRng(seed: number = 42): Rng {
  let s = seed >>> 0;
  return {
    next() {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    },
  };
}
