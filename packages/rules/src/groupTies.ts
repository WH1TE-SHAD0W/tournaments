/**
 * A tie inside one group that the group ranking and the division's criterion left level (RUL-010 item 5): writing a
 * decided order into the group's ranking, and which side of the cut such a tie is on. After either, `qualifiers`
 * runs again on the result.
 */

import { eligibleRanking, notEligible, type QualifierRule, type RankedGroup, type TiedPlayer } from './qualifiers.js';
import { applyTieCriterion, type TieCriterion } from './tieDecider.js';

/** Ranks of level players, best first: a rank of several players is still level. Ids of one group. */
export type Ranks = readonly (readonly string[])[];

/**
 * Writes `ranks` over the places the players of `tie` hold in the group, in rank order, and replaces the tie by the
 * smaller ties that remain (the ranks with several players). `ranks` must hold exactly the players of the tie, and the
 * tie must be one of `unresolvedTies`; anything else leaves the group as it is.
 */
export function orderGroupTie(group: RankedGroup, tie: readonly string[], ranks: Ranks): RankedGroup {
  const at = group.unresolvedTies.indexOf(tie);
  const flat = ranks.flat();
  if (at < 0 || flat.length !== tie.length || new Set(flat).size !== tie.length || flat.some((id) => !tie.includes(id))) return group;
  const from = Math.min(...tie.map((id) => group.ranking.indexOf(id)));
  return {
    ...group,
    ranking: [...group.ranking.slice(0, from), ...flat, ...group.ranking.slice(from + flat.length)],
    unresolvedTies: [...group.unresolvedTies.slice(0, at), ...ranks.filter((r) => r.length > 1), ...group.unresolvedTies.slice(at + 1)],
  };
}

/** The criterion on these players alone, and again on those it leaves level, until it separates no one more (as RUL-008 item 3). */
function separate(group: RankedGroup, ids: readonly string[], criterion: TieCriterion): Ranks {
  if (ids.length < 2) return [ids];
  const tried = applyTieCriterion({ players: ids.map((playerId) => ({ playerId, groupId: group.groupId })), spots: ids.length }, [group], criterion);
  if (!tried.ok || tried.settled.length < 2) return [ids];
  return tried.settled.flatMap((rank) => separate(group, rank.map((p) => p.playerId), criterion));
}

/**
 * RUL-010 item 5, last Default: only eligible players are in a tie. When a club or withdrawn player is level with the
 * others, those others are tried on the criterion again on their own, and the players who take no place stand after them.
 * `decidedOf` gives the order of a finished decider that one of its players has left since (item 2: its result stands), or
 * null. It comes before the criterion, which is then tried only on the players the decider left level (`leftLevel`). One
 * rank with all of them says that they have a decider of their own: they stay a tie, for `applyDecidedOrders`.
 */
export function eligibleTiesOnly(
  group: RankedGroup,
  criterion: TieCriterion,
  decidedOf: (players: readonly TiedPlayer[], leftLevel: boolean) => Ranks | null = () => null,
): RankedGroup {
  const order = (ids: readonly string[], leftLevel: boolean): Ranks => {
    if (ids.length < 2) return [ids];
    const decided = decidedOf(ids.map((playerId) => ({ playerId, groupId: group.groupId })), leftLevel);
    if (!decided) return separate(group, ids, criterion);
    if (decided.length < 2) return [ids];
    return decided.flatMap((rank) => order(rank, true)); // every rank is smaller than the tie, so this ends
  };
  const out = notEligible(group);
  let result = group;
  for (const tie of group.unresolvedTies) {
    const others = tie.filter((id) => out.has(id));
    if (others.length === 0) continue;
    const eligible = tie.filter((id) => !out.has(id));
    const ranks = eligible.length > 0 ? order(eligible, false) : [];
    // One by one: they take no place, so their order among themselves decides nothing and is no tie to settle.
    result = orderGroupTie(result, tie, [...ranks, ...others.map((id) => [id])]);
  }
  return result;
}

/**
 * Applies the decided orders to the group's ties, and to the smaller ties they leave, until none is left with one.
 * `ranksOf` says how a tie of exactly these players was decided, or null while it is not.
 */
export function applyDecidedOrders(group: RankedGroup, ranksOf: (players: readonly TiedPlayer[]) => Ranks | null): RankedGroup {
  let result = group;
  const queue = [...group.unresolvedTies];
  while (queue.length > 0) {
    const tie = queue.shift()!;
    const ranks = ranksOf(tie.map((playerId) => ({ playerId, groupId: group.groupId })));
    if (!ranks || ranks.length < 2) continue; // not decided, or a decider that separated nobody
    const next = orderGroupTie(result, tie, ranks);
    if (next === result) continue;
    result = next;
    queue.push(...ranks.filter((r) => r.length > 1));
  }
  return result;
}

/**
 * The finishing positions (among the eligible players of a group) that surely go through, and the last one that can.
 * They follow from the group sizes alone, so no order inside a group changes them. The two differ by one when a total
 * leaves a position only some places: who takes those depends on the comparison between groups.
 */
export function cutPositions(groups: readonly RankedGroup[], rule: QualifierRule): { readonly allThrough: number; readonly lastPossible: number } {
  if (rule.perGroup !== undefined) return { allThrough: rule.perGroup, lastPossible: rule.perGroup };
  const sizes = groups.map((g) => eligibleRanking(g).length);
  const largest = Math.max(0, ...sizes);
  let left = rule.total;
  for (let position = 1; position <= largest; position++) {
    const here = sizes.filter((n) => n >= position).length;
    if (left < here) return { allThrough: position - 1, lastPossible: left > 0 ? position : position - 1 };
    left -= here;
  }
  return { allThrough: largest, lastPossible: largest };
}

/** Where a tie inside a group is: all of it goes through, some of it may, or none of it can. */
export type GroupTieSide = 'above' | 'across' | 'below';

/**
 * RUL-010 item 5: `above` and `below` only when no order of the tied players could change it; anything else is `across`
 * and the admin's to decide. `spots` is how many of the tied players go through, or null when that waits on the
 * comparison between groups.
 */
export function groupTieSide(
  tie: { readonly positionFrom: number; readonly positionTo: number },
  cut: { readonly allThrough: number; readonly lastPossible: number },
): { readonly side: GroupTieSide; readonly spots: number | null } {
  const { positionFrom: from, positionTo: to } = tie;
  if (to <= cut.allThrough) return { side: 'above', spots: to - from + 1 };
  if (from > cut.lastPossible) return { side: 'below', spots: 0 };
  return { side: 'across', spots: cut.lastPossible > cut.allThrough ? null : cut.allThrough - from + 1 };
}
