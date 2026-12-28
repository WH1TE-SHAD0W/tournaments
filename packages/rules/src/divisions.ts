/**
    * Pure division suggestion and splitting logic (DIV-002).
    */

export type SexRule = 'male' | 'female' | 'any';

/** DIV-015: the two separate pools of players and categories. */
export type PlayerPool = 'regular' | 'sstz';

/** DIV-015 item 1: the pool a player's state puts them in; club players are in the normal one (ADM-022 item 1). */
export function poolOfState(state: 'off' | 'club' | 'sstz'): PlayerPool {
  return state === 'sstz' ? 'sstz' : 'regular';
}

export interface DivisionRule {
  readonly id: string;
  readonly name: string;
  readonly minAge?: number;
  readonly maxAge?: number;
  readonly sex?: SexRule;
  /** DIV-015: the category's pool; absent means the normal one. */
  readonly pool?: PlayerPool;
}

export interface PlayerProfile {
  readonly id: string;
  readonly name: string;
  readonly age: number;
  /** `other` did not state it: they fit only a division for any sex (DIV-001 item 7). */
  readonly sex: 'male' | 'female' | 'other';
  /** ADM-018: a club player; under 18 they are placed only in an adult division (`clubCandidates`). */
  readonly clubPlayer?: boolean;
  /** DIV-015: the player's pool (`poolOfState`); absent means the normal one. */
  readonly pool?: PlayerPool;
}

export interface DivisionSuggestionResult {
  readonly assignments: ReadonlyMap<string, string>; // playerId -> divisionId
  readonly counts: ReadonlyMap<string, number>; // divisionId -> count
  readonly unplaced: readonly string[]; // playerIds matching no rule
  readonly flagged: readonly string[]; // divisionIds with < 3 players (DIV-002 AC4)
  readonly fitsTwo: readonly string[]; // playerIds that fit more than one division (DIV-002 AC5)
}

/** Width of a division's age range; an open end counts as unbounded (DIV-002 AC5). */
function ageRangeWidth(div: DivisionRule): number {
  if (div.maxAge === undefined) return Number.POSITIVE_INFINITY;
  return div.maxAge - (div.minAge ?? 0);
}

/** The lowest adult age (ADM-018). */
export const ADULT_AGE = 18;

/**
 * ADM-018 item 3, DIV-001 items 6 and 7, DIV-004 item 3: the divisions a club player under 18 may go to. Only adult
 * divisions of their sex, that is divisions whose whole range is 18 or over, so never a division that covers an age
 * under 18 (the default `Deti` 0–18 included). Of those, the ones that fit age 18; when none does (an adult range starts
 * above 18, e.g. after `Deti` 0–18 comes 19–35), the ones with the lowest lower age. The caller picks the narrowest.
 */
function clubCandidates(player: PlayerProfile, divisions: readonly DivisionRule[]): DivisionRule[] {
  const adult = divisions.filter((div) => (!div.sex || div.sex === 'any' || div.sex === player.sex) && (div.minAge ?? 0) >= ADULT_AGE);
  const at18 = adult.filter((div) => fits({ ...player, age: ADULT_AGE }, div));
  if (at18.length > 0) return at18;
  const lowest = Math.min(...adult.map((div) => div.minAge ?? 0));
  return adult.filter((div) => (div.minAge ?? 0) === lowest);
}

function fits(player: PlayerProfile, div: DivisionRule): boolean {
  if (div.sex && div.sex !== 'any' && div.sex !== player.sex) return false;
  if (div.minAge !== undefined && player.age < div.minAge) return false;
  if (div.maxAge !== undefined && player.age > div.maxAge) return false;
  return true;
}

/**
 * Suggests a division for each player from age and sex rules (DIV-002 AC1, AC4).
 * - Matches players to divisions based on `minAge`, `maxAge`, and `sex` rule.
 * - Kids division (e.g. under 18, any sex) matches players < 18.
 * - Women division matches female players meeting age criteria.
 * - Men divisions match male players meeting age criteria.
 * - Flags divisions with fewer than 3 players (< 3) for grouping warnings (DIV-002 AC4).
 * - Lists players matching no rule as unplaced (DIV-002 AC1).
 * - A player who fits more than one division goes to the narrowest age range (tie: listed first)
 *   and is listed in `fitsTwo` (DIV-002 AC5).
 * - A player goes only to a division of their own pool (DIV-015 item 3); the club rule for children is for the normal
 *   pool alone (DIV-015 item 4), as only a `club` player has the mark.
 */
export function suggestSplit(
  players: readonly PlayerProfile[],
  divisions: readonly DivisionRule[]
): DivisionSuggestionResult {
  const assignments = new Map<string, string>();
  const counts = new Map<string, number>();
  const unplaced: string[] = [];

  // Initialize counts
  for (const div of divisions) {
    counts.set(div.id, 0);
  }

  const fitsTwo: string[] = [];

  for (const player of players) {
    // DIV-002 AC5: a player who fits several divisions (overlapping ranges, DIV-001 AC4) goes to the
    // narrowest age range; on a tie, the division listed first. Age bounds are inclusive.
    const club = player.clubPlayer === true && player.age < ADULT_AGE;
    const ownPool = divisions.filter((div) => (div.pool ?? 'regular') === (player.pool ?? 'regular'));
    const matching = club ? clubCandidates(player, ownPool) : ownPool.filter((div) => fits(player, div));
    let matched: DivisionRule | null = null;
    for (const div of matching) {
      if (!matched || ageRangeWidth(div) < ageRangeWidth(matched)) matched = div;
    }

    if (matched) {
      assignments.set(player.id, matched.id);
      counts.set(matched.id, (counts.get(matched.id) || 0) + 1);
      if (matching.length > 1) fitsTwo.push(player.id);
    } else {
      unplaced.push(player.id);
    }
  }

  const flagged: string[] = [];
  for (const div of divisions) {
    const count = counts.get(div.id) || 0;
    if (count < 3) {
      flagged.push(div.id);
    }
  }

  return {
    assignments,
    counts,
    unplaced,
    flagged,
    fitsTwo,
  };
}
