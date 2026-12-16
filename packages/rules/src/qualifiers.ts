/**
 * Qualifier selection (RUL-009 AC1, AC3 seed order).
 */

import type { GroupTableRow } from './groupTable.js';

/** A group's final table, best player first (output of `groupTable`). */
export interface RankedGroup {
  readonly groupId: string;
  readonly table: readonly GroupTableRow[];
}

/** Qualifiers per group (default 2 in the app) or as a total for the division. */
export type QualifierRule = { readonly perGroup: number } | { readonly total: number };

export interface Qualifier {
  /** 1-based seed; 1 is the strongest. */
  readonly seed: number;
  readonly playerId: string;
  readonly groupId: string;
  /** 1-based finishing position in the group. */
  readonly position: number;
}

export interface QualifiersResult {
  /** Qualifiers in seed order. */
  readonly qualifiers: readonly Qualifier[];
}

function assertCount(name: string, value: number): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative integer`);
  }
}

/**
 * Picks the qualifiers (RUL-009 AC1) and returns them in seed order (AC3).
 *
 * Seeding goes by finishing position: every group winner, then every runner-up, and so on.
 * Within one position the order is the order of `groups`. That is a deterministic placeholder:
 * comparing same-position players on win percentage, set and point difference (RUL-009 AC2) and
 * reporting a tie for the last spot (RUL-009 AC3, RUL-010) are separate issues and replace the
 * within-position ordering and extend `QualifiersResult`.
 *
 * - `{ perGroup: n }`: the top n of every group (a smaller group gives all its players).
 * - `{ total: n }`: positions are filled in order until n qualifiers are chosen
 *   (capped at the number of players).
 */
export function qualifiers(groups: readonly RankedGroup[], rule: QualifierRule): QualifiersResult {
  const maxSize = groups.reduce((m, g) => Math.max(m, g.table.length), 0);
  let limit: number;
  let perGroupCap: number;
  if ('perGroup' in rule) {
    assertCount('perGroup', rule.perGroup);
    perGroupCap = rule.perGroup;
    limit = Infinity;
  } else {
    assertCount('total', rule.total);
    perGroupCap = maxSize;
    limit = rule.total;
  }

  const out: Qualifier[] = [];
  for (let position = 1; position <= perGroupCap && position <= maxSize; position++) {
    for (const group of groups) {
      const row = group.table[position - 1];
      if (!row) continue;
      if (out.length >= limit) return { qualifiers: out };
      out.push({ seed: out.length + 1, playerId: row.playerId, groupId: group.groupId, position });
    }
  }
  return { qualifiers: out };
}
