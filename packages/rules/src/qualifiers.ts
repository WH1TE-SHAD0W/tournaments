/**
 * Qualifier selection and the cross-group ranking (RUL-009 AC1, AC2, AC3 seed order).
 */

import type { FinishedMatch } from './groupTable.js';
import { playerMatchResult } from './matchResult.js';

/**
 * A group after its matches: the final order and the finished matches.
 * `ranking` is the final order, best first, as `rankGroup` (and any admin decision on its unresolved
 * ties) leaves it; this module never re-ranks inside a group.
 */
export interface RankedGroup {
  readonly groupId: string;
  readonly ranking: readonly string[];
  readonly matches: readonly FinishedMatch[];
  /**
   * Ties inside the group that the ranking criteria could not break and nobody has settled yet: the
   * `tiedGroups` of `rankGroup`. Each is a list of players who stand next to each other in `ranking`
   * (in an arbitrary order). They are reported in `groupTies` when they touch the qualifiers.
   */
  readonly unresolvedTies?: readonly (readonly string[])[];
}

/**
 * Qualifiers per group (default 2 in the app) or as a total for the division; the two exclude each other.
 */
export type QualifierRule =
  | { readonly perGroup: number; readonly total?: never }
  | { readonly total: number; readonly perGroup?: never };

export interface Qualifier {
  /** 1-based seed; 1 is the strongest. */
  readonly seed: number;
  readonly playerId: string;
  readonly groupId: string;
  /** 1-based finishing position in the group. */
  readonly position: number;
}

/** A player in a tie, with the group they come from. */
export interface TiedPlayer {
  readonly playerId: string;
  readonly groupId: string;
}

/**
 * Players of one finishing position who are equal on win percentage, set difference and point
 * difference. The order of `players` is by `groupId` for a stable output only; it is NOT a ranking.
 */
export interface SamePositionTie {
  readonly position: number;
  readonly players: readonly TiedPlayer[];
  /** The seeds the tied players occupy among themselves, as a 1-based inclusive range. */
  readonly seedFrom: number;
  readonly seedTo: number;
}

/**
 * A tie that straddles the last qualifying spot: `spots` places are open and `players` compete for them.
 * None of them is in `qualifiers`. It is to be settled by the decider (RUL-010, #352).
 */
export interface LastSpotTie {
  readonly position: number;
  readonly spots: number;
  readonly players: readonly TiedPlayer[];
}

/**
 * A tie inside one group that is not settled and reaches the qualifiers. The tied players stand in
 * positions `positionFrom` to `positionTo` of the group; `qualified` of them are among `qualifiers`, listed
 * in the group's ranking order, which is provisional. When `qualified` is less than the number of
 * players, the tie decides who qualifies (RUL-010); otherwise it decides only their seeds.
 */
export interface GroupTie {
  readonly groupId: string;
  readonly players: readonly string[];
  readonly positionFrom: number;
  readonly positionTo: number;
  readonly qualified: number;
}

export interface QualifiersResult {
  readonly ok: true;
  /** Qualifiers in seed order; fewer than asked for when a tie straddles the last spot. */
  readonly qualifiers: readonly Qualifier[];
  /** Ties that remain among the qualifiers, in seed order (not broken by group or id). */
  readonly ties: readonly SamePositionTie[];
  /** The tie for the last spot, or null. */
  readonly lastSpotTie: LastSpotTie | null;
  /** Unsettled ties inside a group that touch the qualifiers, in group id order. */
  readonly groupTies: readonly GroupTie[];
}

export type QualifiersError = {
  readonly ok: false;
  readonly error: 'invalid_count' | 'invalid_group';
};

interface Tally {
  readonly won: number;
  readonly played: number;
  readonly setDiff: number;
  readonly pointDiff: number;
}

/**
 * What one player's results count for in the cross-group comparison (RUL-009 AC2): the matches of
 * `playerMatchResult` (which says how walkovers, retirements and unfinished matches count), except those
 * against a player in `excluded` (the last-placed players of a larger group).
 */
function tally(playerId: string, matches: readonly FinishedMatch[], excluded: ReadonlySet<string>): Tally {
  let won = 0;
  let played = 0;
  let setDiff = 0;
  let pointDiff = 0;
  for (const m of matches) {
    const r = playerMatchResult(m, playerId);
    if (!r || excluded.has(m.player1Id === playerId ? m.player2Id : m.player1Id)) continue;
    played++;
    if (r.won) won++;
    setDiff += r.setsFor - r.setsAgainst;
    pointDiff += r.pointsFor - r.pointsAgainst;
  }
  return { won, played, setDiff, pointDiff };
}

/**
 * Orders by win percentage, then set difference, then point difference; best first, 0 when equal.
 * The percentage is compared as an exact fraction (cross-multiplied); no matches counts as 0%.
 */
function compareTallies(a: Tally, b: Tally): number {
  const left = a.won * Math.max(b.played, 1);
  const right = b.won * Math.max(a.played, 1);
  if (left !== right) return right - left;
  if (a.setDiff !== b.setDiff) return b.setDiff - a.setDiff;
  return b.pointDiff - a.pointDiff;
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Picks the qualifiers (RUL-009 AC1) and returns them in seed order (AC3).
 *
 * Seeding goes by finishing position: every group winner, then every runner-up, and so on.
 *
 * Within one position (AC2) the players are always compared, on win percentage, then set difference,
 * then point difference, ignoring results against the last-placed players of the larger groups: of the
 * groups that have a player at that position, the larger ones lose their last-placed players until each
 * is as big as the smallest of them. With equal groups nothing is left out, and the comparison still
 * decides the seeds (BRK-004: seeds come only from the group results). A player at that position is never
 * one of the left-out players, so every compared player counts all results against the others that stay.
 *
 * A tie that remains is never broken by array order or id: it is reported in `ties`, and a tie that
 * straddles the last spot is held back in `lastSpotTie` for the criterion and the decider (RUL-010).
 * Until a tie is settled, the tied players' seeds are listed in `groupId` order and are provisional;
 * that order is not a ranking.
 *
 * - `{ perGroup: n }`: the top n of every group (a smaller group gives all its players).
 * - `{ total: n }`: positions are filled in order until n qualifiers are chosen
 *   (capped at the number of players).
 *
 * A tie inside a group that its own ranking could not break comes in as `unresolvedTies` and is reported
 * in `groupTies` when it touches the qualifiers, also when it lies above the last spot, where it decides
 * seeds. A tie that is not consecutive in the ranking, or names a player outside the group, is
 * `invalid_group`. A match with a player outside the group's ranking is `invalid_group`. The result does not depend on the order
 * of `groups` or of their matches.
 */
export function qualifiers(
  groups: readonly RankedGroup[],
  rule: QualifierRule,
): QualifiersResult | QualifiersError {
  const count = rule.perGroup !== undefined ? rule.perGroup : rule.total;
  if (count === undefined || !Number.isInteger(count) || count < 0) {
    return { ok: false, error: 'invalid_count' };
  }
  const ids = new Set(groups.map((g) => g.groupId));
  const players = groups.flatMap((g) => g.ranking);
  const badTie = groups.some((g) =>
    (g.unresolvedTies ?? []).some((tie) => {
      const at = tie.map((id) => g.ranking.indexOf(id)).sort((a, b) => a - b);
      return tie.length < 2 || at[0] < 0 || at.some((v, i) => i > 0 && v !== at[i - 1] + 1);
    }),
  );
  const outside = badTie || groups.some((g) => g.matches.some((m) => !g.ranking.includes(m.player1Id) || !g.ranking.includes(m.player2Id)));
  if (ids.size !== groups.length || new Set(players).size !== players.length || outside) {
    return { ok: false, error: 'invalid_group' };
  }

  const ordered = [...groups].sort((a, b) => byText(a.groupId, b.groupId));
  const maxSize = ordered.reduce((m, g) => Math.max(m, g.ranking.length), 0);
  const total = rule.perGroup === undefined ? count : Infinity;
  const lastPosition = rule.perGroup === undefined ? maxSize : Math.min(count, maxSize);

  const out: Qualifier[] = [];
  const ties: SamePositionTie[] = [];
  let lastSpotTie: LastSpotTie | null = null;

  for (let position = 1; position <= lastPosition && lastSpotTie === null && out.length < total; position++) {
    const here = ordered.filter((g) => g.ranking.length >= position);
    const smallest = here.reduce((m, g) => Math.min(m, g.ranking.length), Infinity);
    const scored = here.map((group) => ({
      group,
      playerId: group.ranking[position - 1],
      tally: tally(group.ranking[position - 1], group.matches, new Set(group.ranking.slice(smallest))),
    }));
    scored.sort((a, b) => compareTallies(a.tally, b.tally) || byText(a.group.groupId, b.group.groupId));
    const blocks: (typeof scored)[] = [];
    for (const s of scored) {
      const block = blocks[blocks.length - 1];
      if (block && compareTallies(block[0].tally, s.tally) === 0) block.push(s);
      else blocks.push([s]);
    }

    for (const block of blocks) {
      const open = total - out.length;
      if (open <= 0) break;
      const tied = block.map((b) => ({ playerId: b.playerId, groupId: b.group.groupId }));
      if (block.length > open) {
        lastSpotTie = { position, spots: open, players: tied };
        break;
      }
      if (block.length > 1) ties.push({ position, players: tied, seedFrom: out.length + 1, seedTo: out.length + block.length });
      for (const b of block) {
        out.push({ seed: out.length + 1, playerId: b.playerId, groupId: b.group.groupId, position });
      }
    }
  }

  const qualified = new Set(out.map((q) => q.playerId));
  const groupTies: GroupTie[] = [];
  for (const g of ordered) {
    for (const tie of g.unresolvedTies ?? []) {
      const inside = tie.filter((id) => qualified.has(id)).length;
      if (inside === 0) continue;
      const at = tie.map((id) => g.ranking.indexOf(id) + 1).sort((a, b) => a - b);
      groupTies.push({
        groupId: g.groupId,
        players: [...tie].sort((a, b) => g.ranking.indexOf(a) - g.ranking.indexOf(b)),
        positionFrom: at[0],
        positionTo: at[at.length - 1],
        qualified: inside,
      });
    }
  }
  groupTies.sort((a, b) => byText(a.groupId, b.groupId) || a.positionFrom - b.positionFrom);
  return { ok: true, qualifiers: out, ties, lastSpotTie, groupTies };
}

export { tally as crossGroupTally, compareTallies as compareCrossGroupTallies };
export type { Tally as CrossGroupTally };
