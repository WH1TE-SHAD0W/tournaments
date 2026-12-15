/**
    * Pure division suggestion and splitting logic (DIV-002).
    */

export type SexRule = 'male' | 'female' | 'any';

export interface DivisionRule {
  readonly id: string;
  readonly name: string;
  readonly minAge?: number;
  readonly maxAge?: number;
  readonly sex?: SexRule;
}

export interface PlayerProfile {
  readonly id: string;
  readonly name: string;
  readonly age: number;
  readonly sex: 'male' | 'female';
}

export interface DivisionSuggestionResult {
  readonly assignments: ReadonlyMap<string, string>; // playerId -> divisionId
  readonly counts: ReadonlyMap<string, number>; // divisionId -> count
  readonly unplaced: readonly string[]; // playerIds matching no rule
  readonly flagged: readonly string[]; // divisionIds with < 3 players (DIV-002 AC4)
}

/**
 * Suggests a division for each player from age and sex rules (DIV-002 AC1, AC4).
 * - Matches players to divisions based on `minAge`, `maxAge`, and `sex` rule.
 * - Kids division (e.g. under 18, any sex) matches players < 18.
 * - Women division matches female players meeting age criteria.
 * - Men divisions match male players meeting age criteria.
 * - Flags divisions with fewer than 3 players (< 3) for grouping warnings (DIV-002 AC4).
 * - Lists players matching no rule as unplaced (DIV-002 AC1).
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

  for (const player of players) {
    // Find the first matching division rule
    let matchedDivId: string | null = null;

    for (const div of divisions) {
      // Check sex
      if (div.sex && div.sex !== 'any' && div.sex !== player.sex) {
        continue;
      }

      // Check minAge (inclusive, e.g. minAge: 18)
      if (div.minAge !== undefined && player.age < div.minAge) {
        continue;
      }

      // Check maxAge (inclusive or exclusive? Usually age ranges like men 18-35 mean age <= 35, or kids < 18.
      // DIV-001 / DIV-002: kids everyone under 18 (age < 18), men 18-35 (age >= 18 and age <= 35 or maxAge).
      // Let's treat maxAge as inclusive (player.age <= maxAge) or if strictly under 18, maxAge: 17 or maxAge: 18 with special check.
      // Wait, let's support standard inclusive maxAge unless specified as < 18. If kids is under 18, maxAge could be 17.99 or check maxAge.
      // Better yet, let's check: if maxAge is defined, player.age <= div.maxAge. For kids (under 18), maxAge: 17 or maxAge: 18 with player.age < 18 if min/max semantics.
      // Let's refine age check: if div.maxAge !== undefined, player.age <= div.maxAge (or < 18 if kids).
      // To be robust for default divisions (kids: maxAge 17, men 18-35: min 18 max 35, men 36-65: min 36 max 65, men 65+: min 65):
      if (div.maxAge !== undefined && player.age > div.maxAge) {
        continue;
      }

      matchedDivId = div.id;
      break;
    }

    if (matchedDivId) {
      assignments.set(player.id, matchedDivId);
      counts.set(matchedDivId, (counts.get(matchedDivId) || 0) + 1);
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
  };
}
