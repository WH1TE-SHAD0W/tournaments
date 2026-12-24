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
   * `tiedGroups` of `rankGroup` (pass `[]` when there are none). Each is a list of players who stand next
   * to each other in `ranking` (in an arbitrary order). Required, so that a tie cannot be forgotten.
   */
  readonly unresolvedTies: readonly (readonly string[])[];
  /**
   * Players of `ranking` who are withdrawn and take no qualifying place (BRK-002 Default): the next player
   * moves up. A withdrawn player still counts for the size of the group and for who is last-placed (the
   * results against the last-placed players of larger groups are left out, RUL-009 item 2), and every result
   * played against him, walkovers included, stands. So `ranking` and `unresolvedTies` are the full ones,
   * withdrawn players included; only the places go to the others. Must be players of `ranking`.
   */
  readonly withdrawn?: readonly string[];
  /**
   * Players of `ranking` who are not eligible to advance (club players, RUL-009 item 4, ADM-018): they keep
   * their place in the ranking, count for the size of the group and for who is last-placed, and the results
   * against them stand, exactly like `withdrawn`; they take no qualifying place and are left out of every tie
   * for a place, so the next eligible player takes the spot. A group with fewer eligible players than its
   * spots leaves the rest empty. Must be players of `ranking`.
   */
  readonly ineligible?: readonly string[];
}

/** The players of `group` who can take no place: the withdrawn and the ineligible ones. */
export function notEligible(group: Pick<RankedGroup, 'withdrawn' | 'ineligible'>): ReadonlySet<string> {
  return new Set([...(group.withdrawn ?? []), ...(group.ineligible ?? [])]);
}

/** The players of a group who can take a place, best first: the ranking without the withdrawn and ineligible players. */
export function eligibleRanking(group: Pick<RankedGroup, 'ranking' | 'withdrawn' | 'ineligible'>): readonly string[] {
  const out = notEligible(group);
  return out.size === 0 ? group.ranking : group.ranking.filter((id) => !out.has(id));
}

/**
 * The size rule of RUL-009 item 2 for one position: of the groups that have an eligible player at `position`,
 * the size of the smallest (counted with the withdrawn players), and so who is left out in each group: the
 * players of its full ranking from that size on. Shared with the tie criterion so that both leave out the same.
 */
export function leftOutAt(groups: readonly RankedGroup[], position: number): { readonly smallest: number; readonly leftOut: (g: RankedGroup) => ReadonlySet<string> } {
  const smallest = groups.filter((g) => eligibleRanking(g).length >= position).reduce((m, g) => Math.min(m, g.ranking.length), Infinity);
  return { smallest, leftOut: (g) => new Set(g.ranking.slice(smallest)) };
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
 * With `oneGroupBracket` (see `qualifiers`) the players of a tie are of one group and share its best place,
 * `position`; they are listed by id.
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
 * A tie inside one group that is not settled and matters for the result: it starts at or above the last
 * position compared, or it crosses the line below which the players of a larger group are left out of
 * the comparison (RUL-009 item 2). The tied players stand in positions `positionFrom` to `positionTo`
 * of the group, in an arbitrary order that is provisional.
 * - `positionsCompared`: how many of those positions were compared (are at or above the last position
 *   compared). This is not a number of open places.
 * - `qualified`: how many of the tied players are among `qualifiers` by that provisional order.
 * - `heldBack`: some but not all of them qualify, so the tie decides who does: none of its players is in
 *   `qualifiers` (the ones the provisional order let in are taken out until the tie is settled).
 */
export interface GroupTie {
  readonly groupId: string;
  readonly players: readonly string[];
  readonly positionFrom: number;
  readonly positionTo: number;
  readonly positionsCompared: number;
  readonly qualified: number;
  readonly heldBack: boolean;
}

interface QualifiersBase {
  readonly ok: true;
  /**
   * Qualifiers in seed order. A `seed` number is final only when `status` is `settled`; in every other
   * status it is provisional.
   */
  readonly qualifiers: readonly Qualifier[];
}

/** Nothing is left to settle: the qualifiers and their seeds are final. */
export interface SettledQualifiers extends QualifiersBase {
  readonly status: 'settled';
  readonly ties: readonly [];
  readonly lastSpotTie: null;
  readonly groupTies: readonly [];
}

/**
 * The qualifiers are final but some seeds are not: players of different groups (or of the only group,
 * with `oneGroupBracket`) are level on every criterion (`ties`), and until they are ordered their seeds follow `groupId` order, which can decide a
 * bye. Order them as the Default (seed order) under RUL-010 says: try the division's criterion, then one
 * recorded `drawTie` per tie, each with its own seed made by the server (the bracket seeding, #353).
 */
export interface SeedTiesQualifiers extends QualifiersBase {
  readonly status: 'seed_ties';
  /** Players level on all criteria, in seed order (never broken by group or id). Not empty. */
  readonly ties: readonly SamePositionTie[];
  readonly lastSpotTie: null;
  readonly groupTies: readonly [];
}

/**
 * Ties are left to settle, so `qualifiers` is NOT final. Settle `groupTies` first (put the settled
 * order into the group's `ranking` and drop the tie from its `unresolvedTies`), run `qualifiers`
 * again, then settle `lastSpotTie` (RUL-010).
 */
export interface UnsettledQualifiers extends QualifiersBase {
  readonly status: 'ties_to_settle';
  readonly ties: readonly SamePositionTie[];
  /** The tie for the last spot, or null. None of its players is in `qualifiers`. */
  readonly lastSpotTie: LastSpotTie | null;
  /** Unsettled ties inside a group that matter, in group id order. */
  readonly groupTies: readonly GroupTie[];
}

export type QualifiersResult = SettledQualifiers | SeedTiesQualifiers | UnsettledQualifiers;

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
 * in `groupTies` when it starts at or above the last position compared (above the last spot it decides
 * seeds) or crosses the line below which a larger group's players are left out. When `status` is
 * `ties_to_settle` the qualifiers are not final: settle `groupTies` first, run again, then settle `lastSpotTie`. A tie that is not consecutive in the ranking, or names a player outside the group, is
 * `invalid_group`. A match with a player outside the group's ranking is `invalid_group`.
 * A player in `withdrawn` takes no place and the next one moves up, but counts for the size of his group and for
 * who is last-placed, and the results against him stand (see `RankedGroup.withdrawn`). A player in `ineligible` (a club
 * player, RUL-009 item 4) is treated the same way. The result does not depend on the order
 * of `groups` or of their matches.
 *
 * `oneGroupBracket`: the division is one group followed by a bracket (BRK-002 item 4). A tie inside the group
 * whose players all qualify then decides only their seeds, so it is reported in `ties` for the recorded draw and
 * not in `groupTies` (RUL-010 item 4, owner's decision #1525). A tie across the last spot stays a group tie. It
 * has no effect with more than one group.
 */
export function qualifiers(
  groups: readonly RankedGroup[],
  rule: QualifierRule,
  options: { readonly oneGroupBracket?: boolean } = {},
): QualifiersResult | QualifiersError {
  const count = rule.perGroup !== undefined ? rule.perGroup : rule.total;
  if (count === undefined || !Number.isInteger(count) || count < 0) {
    return { ok: false, error: 'invalid_count' };
  }
  const ids = new Set(groups.map((g) => g.groupId));
  const players = groups.flatMap((g) => g.ranking);
  const badTie = groups.some((g) =>
    (g.unresolvedTies as readonly unknown[] | undefined) === undefined ||
    g.unresolvedTies.some((tie) => {
      const at = tie.map((id) => g.ranking.indexOf(id)).sort((x, y) => x - y);
      return tie.length < 2 || at[0] < 0 || at.some((v, i) => i > 0 && v !== at[i - 1] + 1);
    }),
  );
  const outside = badTie || groups.some((g) => [...(g.withdrawn ?? []), ...(g.ineligible ?? [])].some((id) => !g.ranking.includes(id)) || g.matches.some((m) => !g.ranking.includes(m.player1Id) || !g.ranking.includes(m.player2Id)));
  if (ids.size !== groups.length || new Set(players).size !== players.length || outside) {
    return { ok: false, error: 'invalid_group' };
  }

  const ordered = [...groups].sort((a, b) => byText(a.groupId, b.groupId));
  const eligible = new Map(ordered.map((g) => [g.groupId, eligibleRanking(g)]));
  const maxSize = ordered.reduce((m, g) => Math.max(m, (eligible.get(g.groupId) as readonly string[]).length), 0);
  const total = rule.perGroup === undefined ? count : Infinity;
  const lastPosition = rule.perGroup === undefined ? maxSize : Math.min(count, maxSize);

  const out: Qualifier[] = [];
  const ties: SamePositionTie[] = [];
  let lastSpotTie: LastSpotTie | null = null;

  for (let position = 1; position <= lastPosition && lastSpotTie === null && out.length < total; position++) {
    const here = ordered.filter((g) => (eligible.get(g.groupId) as readonly string[]).length >= position);
    const { leftOut } = leftOutAt(ordered, position);
    const scored = here.map((group) => {
      const playerId = (eligible.get(group.groupId) as readonly string[])[position - 1];
      return { group, playerId, tally: tally(playerId, group.matches, leftOut(group)) };
    });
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

  // Group ties that matter. The last position compared is where the fill stopped.
  const lastCompared = Math.max(0, ...out.map((q) => q.position), lastSpotTie?.position ?? 0, rule.perGroup === undefined ? 0 : lastPosition);
  const leftOutFrom = (position: number) => leftOutAt(ordered, position).smallest;
  const provisional = new Set(out.map((q) => q.playerId));
  const groupTies: GroupTie[] = [];
  const drawInGroup = options.oneGroupBracket === true && groups.length === 1;
  /** The place the players of a drawn tie of the only group share. */
  const sharedPosition = new Map<string, number>();
  for (const g of ordered) {
    const elig = eligible.get(g.groupId) as readonly string[];
    const withdrawn = notEligible(g);
    for (const fullTie of g.unresolvedTies) {
      // Withdrawn and ineligible players take no place: a tie is what is left of it among the others
      // (BRK-002 Default, RUL-009 item 4).
      const tie = fullTie.filter((id) => !withdrawn.has(id));
      if (tie.length < 2) continue;
      const at = tie.map((id) => elig.indexOf(id) + 1).sort((x, y) => x - y);
      const from = at[0];
      const to = at[at.length - 1];
      // The left-out line is drawn in the full ranking (the withdrawn players count for the size).
      const fullAt = fullTie.map((id) => g.ranking.indexOf(id) + 1).sort((x, y) => x - y);
      let crossesLine = false;
      for (let p = 1; p <= lastCompared; p++) {
        const smallest = leftOutFrom(p);
        if (g.ranking.length > smallest && fullAt[0] <= smallest && smallest < fullAt[fullAt.length - 1]) crossesLine = true;
      }
      if (from > lastCompared && !crossesLine) continue;
      const qualified = tie.filter((id) => provisional.has(id)).length;
      if (drawInGroup && qualified === tie.length) {
        for (const id of tie) sharedPosition.set(id, from);
        ties.push({ position: from, players: [...tie].sort(byText).map((playerId) => ({ playerId, groupId: g.groupId })), seedFrom: from, seedTo: to });
        continue;
      }
      groupTies.push({
        groupId: g.groupId,
        players: [...tie].sort((x, y) => elig.indexOf(x) - elig.indexOf(y)),
        positionFrom: from,
        positionTo: to,
        positionsCompared: Math.max(0, Math.min(to, lastCompared) - from + 1),
        qualified,
        heldBack: qualified > 0 && qualified < tie.length,
      });
    }
  }
  groupTies.sort((x, y) => byText(x.groupId, y.groupId) || x.positionFrom - y.positionFrom);

  // Players of a tie that decides who qualifies are held back, like the last-spot tie.
  const held = new Set(groupTies.filter((t) => t.heldBack).flatMap((t) => t.players));
  const kept = out.filter((q) => !held.has(q.playerId)).map((q, i) => ({ ...q, seed: i + 1, position: sharedPosition.get(q.playerId) ?? q.position }));
  const seedOf = new Map(kept.map((q) => [q.playerId, q.seed]));
  const keptTies = ties
    .map((t) => ({ ...t, players: t.players.filter((p) => seedOf.has(p.playerId)) }))
    .filter((t) => t.players.length > 1)
    .map((t) => {
      const seeds = t.players.map((p) => seedOf.get(p.playerId) as number);
      return { ...t, seedFrom: Math.min(...seeds), seedTo: Math.max(...seeds) };
    })
    .sort((x, y) => x.seedFrom - y.seedFrom);

  if (groupTies.length === 0 && lastSpotTie === null) {
    if (keptTies.length === 0) return { ok: true, status: 'settled', qualifiers: kept, ties: [], lastSpotTie: null, groupTies: [] };
    return { ok: true, status: 'seed_ties', qualifiers: kept, ties: keptTies, lastSpotTie: null, groupTies: [] };
  }
  return { ok: true, status: 'ties_to_settle', qualifiers: kept, ties: keptTies, lastSpotTie, groupTies };
}

export { tally as crossGroupTally, compareTallies as compareCrossGroupTallies };
export type { Tally as CrossGroupTally };
