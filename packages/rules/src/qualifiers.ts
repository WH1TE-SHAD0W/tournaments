/**
 * Qualifier selection and the cross-group ranking (RUL-009 AC1, AC2, AC3 seed order).
 */

import type { FinishedMatch } from './groupTable.js';

/**
 * A group after its matches: the final order and the finished matches.
 * `ranking` is the final order, best first, as `rankGroup` (and any admin decision on its unresolved
 * ties) leaves it; this module never re-ranks inside a group.
 */
export interface RankedGroup {
  readonly groupId: string;
  readonly ranking: readonly string[];
  readonly matches: readonly FinishedMatch[];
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

export interface QualifiersResult {
  readonly ok: true;
  /** Qualifiers in seed order; fewer than asked for when a tie straddles the last spot. */
  readonly qualifiers: readonly Qualifier[];
  /** Ties that remain among the qualifiers, in seed order (not broken by group or id). */
  readonly ties: readonly SamePositionTie[];
  /** The tie for the last spot, or null. */
  readonly lastSpotTie: LastSpotTie | null;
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
 * What one player's results count for in the cross-group comparison (RUL-009 AC2).
 * - Matches against a player in `excluded` (the last-placed players of a larger group) are left out.
 * - A match counts only when it has a winner. A walkover or retirement win is a win, a loss a loss.
 * - Set difference: sets by points (the higher score wins the set). A walkover credits the winner
 *   with the sets needed (`sets.length`, as `walkoverResult` records it: 2-0, 3-0, 4-0) and nobody
 *   with more. A retirement keeps the sets played.
 * - Point difference: points as recorded. A flagged walkover records none; the 11-0 mode records 11 per set.
 */
function tally(playerId: string, matches: readonly FinishedMatch[], excluded: ReadonlySet<string>): Tally {
  let won = 0;
  let played = 0;
  let setDiff = 0;
  let pointDiff = 0;
  for (const m of matches) {
    const first = m.player1Id === playerId;
    if (!first && m.player2Id !== playerId) continue;
    const opponent = first ? m.player2Id : m.player1Id;
    if (excluded.has(opponent) || !m.winnerId) continue;
    played++;
    if (m.winnerId === playerId) won++;
    let mine = 0;
    let theirs = 0;
    let pointsMine = 0;
    let pointsTheirs = 0;
    for (const s of m.sets) {
      const a = first ? s.player1Points : s.player2Points;
      const b = first ? s.player2Points : s.player1Points;
      pointsMine += a;
      pointsTheirs += b;
      if (!m.isWalkover) {
        if (a > b) mine++;
        else if (b > a) theirs++;
      }
    }
    if (m.isWalkover) {
      if (m.winnerId === playerId) mine = m.sets.length;
      else theirs = m.sets.length;
    }
    setDiff += mine - theirs;
    pointDiff += pointsMine - pointsTheirs;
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
 * Within one position (AC2), when the groups differ in size or a total does not divide evenly between
 * the groups, the players are compared on win percentage, then set difference, then point difference,
 * ignoring results against the last-placed players of the larger groups. Default: of the groups that
 * have a player at that position, the largest ones lose their last-placed players until each is as big
 * as the smallest of them. A player at that position is never one of those, so every compared
 * player counts all results against the others that stay (and when the groups compared are equal in size
 * nothing is left out).
 * When groups are equal in size and the total divides evenly, there is nothing to compare and the order
 * within a position is by `groupId`.
 *
 * A tie that remains is never broken by array order or id: it is reported in `ties`, and a tie that
 * straddles the last spot is held back in `lastSpotTie` for the decider (RUL-010, #352). The order of
 * the tied players inside those fields is by `groupId` and is not a ranking.
 *
 * - `{ perGroup: n }`: the top n of every group (a smaller group gives all its players).
 * - `{ total: n }`: positions are filled in order until n qualifiers are chosen
 *   (capped at the number of players).
 *
 * The result does not depend on the order of `groups`, of their players or of their matches.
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
  if (ids.size !== groups.length || new Set(players).size !== players.length) {
    return { ok: false, error: 'invalid_group' };
  }

  const ordered = [...groups].sort((a, b) => byText(a.groupId, b.groupId));
  const maxSize = ordered.reduce((m, g) => Math.max(m, g.ranking.length), 0);
  const minSize = ordered.reduce((m, g) => Math.min(m, g.ranking.length), Infinity);
  const total = rule.perGroup === undefined ? count : Infinity;
  const lastPosition = rule.perGroup === undefined ? maxSize : Math.min(count, maxSize);
  const compare =
    ordered.length > 0 &&
    (minSize !== maxSize || (rule.perGroup === undefined && count % ordered.length !== 0));

  const out: Qualifier[] = [];
  const ties: SamePositionTie[] = [];
  let lastSpotTie: LastSpotTie | null = null;

  for (let position = 1; position <= lastPosition && lastSpotTie === null && out.length < total; position++) {
    const here = ordered.filter((g) => g.ranking.length >= position);
    let blocks: { readonly group: RankedGroup; readonly playerId: string }[][];
    if (compare) {
      const smallest = here.reduce((m, g) => Math.min(m, g.ranking.length), Infinity);
      const scored = here.map((group) => ({
        group,
        playerId: group.ranking[position - 1],
        tally: tally(group.ranking[position - 1], group.matches, new Set(group.ranking.slice(smallest))),
      }));
      scored.sort((a, b) => compareTallies(a.tally, b.tally) || byText(a.group.groupId, b.group.groupId));
      const grouped: (typeof scored)[] = [];
      for (const s of scored) {
        const block = grouped[grouped.length - 1];
        if (block && compareTallies(block[0].tally, s.tally) === 0) block.push(s);
        else grouped.push([s]);
      }
      blocks = grouped;
    } else {
      blocks = here.map((group) => [{ group, playerId: group.ranking[position - 1] }]);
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
  return { ok: true, qualifiers: out, ties, lastSpotTie };
}
