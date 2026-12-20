/**
 * Club players (ADM-018). The placement rule for a club player under 18 lives in `suggestSplit` (divisions.ts,
 * `PlayerProfile.clubPlayer`); this module re-exports the adult age for callers and holds the share check the
 * start confirmation warns with (ADM-019 item 3, DIV-004 item 5).
 */
export { ADULT_AGE } from './divisions.js';

/** What the start confirmation knows before the draw: the planned group sizes and the club players it counts. */
export interface ClubShareInput {
  /** The planned size of each group, group A first (DIV-005). */
  sizes: readonly number[];
  /** Club players the division would start with (ADM-018). */
  clubCount: number;
  /** Club players already placed in each planned group, in the same order as `sizes` (DIV-006). */
  placedClubPerGroup: readonly number[];
}

export interface ClubShareWarnings {
  /** Indexes of the planned groups whose already placed club players alone are over a quarter of the group. */
  groups: number[];
  /**
   * Set when no draw can keep every group under the threshold: the division's club players and the largest number
   * that still fits (the sum of a quarter, rounded down, of each planned group's size). Null when they fit.
   */
  division: { clubCount: number; limit: number } | null;
}

/** Over the threshold is strictly more than a quarter of the group (ADM-019 Default: 4 or 5 from 2, 8 from 3). */
function overQuarter(clubPlayers: number, size: number): boolean {
  return clubPlayers * 4 > size;
}

/**
 * ADM-019 item 3 and its Default (DIV-004 item 5): the warnings the start confirmation shows before a division's
 * groups are drawn. Pure: it reads only the planned sizes and the placements the confirmation already knows, and it
 * never decides anything — the admin may start anyway and regroup by hand (DIV-007). With no planned group (a
 * division straight to its bracket, or none to start) there is nothing to warn about.
 */
export function clubShareWarnings(input: ClubShareInput): ClubShareWarnings {
  if (input.sizes.length === 0) return { groups: [], division: null };
  const groups: number[] = [];
  input.sizes.forEach((size, index) => {
    if (overQuarter(input.placedClubPerGroup[index] ?? 0, size)) groups.push(index);
  });
  const limit = input.sizes.reduce((sum, size) => sum + Math.floor(size / 4), 0);
  return { groups, division: input.clubCount > limit ? { clubCount: input.clubCount, limit } : null };
}
