/**
 * Random number generator interface and implementations for pure tournament rules (ADR 0005).
 * No I/O, no clock, randomness only through an injected Rng generator.
 */

export interface Rng {
  /** Returns the next pseudo-random number in the range [0, 1). */
  next(): number;
}

/**
 * Mulberry32 PRNG: a fast, high-quality 32-bit pseudo-random number generator
 * that provides a deterministic sequence for a given seed.
 */
export function createMulberry32(seed: number): Rng {
  let s = seed >>> 0;
  return {
    next(): number {
      s += 0x6d2b79f5;
      let t = Math.imul(s ^ (s >>> 15), s | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}

/**
 * Convenience alias for createMulberry32 or any deterministic RNG for draws.
 */
export function createSeededRng(seed: number = 42): Rng {
  return createMulberry32(seed);
}
