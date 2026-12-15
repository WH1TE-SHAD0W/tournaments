/**
 * Pure table tennis scoring rules (RUL-001).
 */

/**
 * Decides whether a single table tennis set is finished (RUL-001 AC1).
 * A set is finished when a player has at least 11 points and leads by at least 2.
 * Non-integer or negative point counts are not valid finished sets and return false.
 */
export function isSetFinished(a: number, b: number): boolean {
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0) {
    return false;
  }

  return Math.max(a, b) >= 11 && Math.abs(a - b) >= 2;
}
