import { describe, expect, it } from 'vitest';
import { fixedPlaces, groupLetter, groupPlan, isDrawn, keepsEveryPlace, moveSeed, redrawsGroups, seedGroups, seedsRefused, toggleSeed } from '../start-preview-model';

const base = { groupSize: 4, groupCount: null, qualifiersCount: 2, qualifiersMode: 'per_group' as const, smallDivisionChoice: null };

describe('start preview model (#1113)', () => {
  it('DIV-004 AC2: the plan shows the groups, round-robin matches and qualifiers the start will make', () => {
    // 10 players at target size 4: groups of 4, 3, 3 → 6 + 3 + 3 matches; top 2 of each group.
    const plan = groupPlan(base, 10);
    expect([...plan.sizes].sort()).toEqual([3, 3, 4]);
    expect(plan.matches).toBe(12);
    expect(plan.qualifiers).toBe(6);
    expect(plan.uneven).toBe(false);
    expect(groupPlan({ ...base, qualifiersMode: 'total', qualifiersCount: 4 }, 10).qualifiers).toBe(4);
    expect(groupPlan({ ...base, groupCount: 2 }, 10).sizes).toEqual([5, 5]);
  });

  it('DIV-004 AC2: a small division that chose one group is one group; an empty one makes nothing', () => {
    expect(groupPlan({ ...base, smallDivisionChoice: 'one_group' }, 5).sizes).toEqual([5]);
    expect(groupPlan(base, 0)).toMatchObject({ sizes: [], matches: 0 });
  });

  it('DIV-005 AC3: under 6 players the plan is one group whatever the group count or stored choice, as the server starts it', () => {
    expect(groupPlan({ ...base, groupCount: 2 }, 5).sizes).toEqual([5]);
    expect(groupPlan({ ...base, groupCount: 2, smallDivisionChoice: 'straight_to_bracket' }, 4).sizes).toEqual([4]);
    // From 6 players the group count decides again.
    expect(groupPlan({ ...base, groupCount: 2 }, 6).sizes).toEqual([3, 3]);
  });

  it('DIV-006 AC1: the plan flags groups that differ by more than one or hold under 3 players', () => {
    // 8 players in 2 groups, 5 pinned in group A: A keeps 5, B gets 3 (they differ by 2).
    expect(groupPlan(base, 8, [5, 0])).toMatchObject({ sizes: [5, 3], uneven: true });
    expect(groupPlan(base, 8).uneven).toBe(false);
  });

  it('DIV-011 AC3: seeds go in snake order over the groups', () => {
    expect(seedGroups(5, [4, 4, 4])).toEqual([0, 1, 2, 2, 1]);
    expect(groupLetter(0)).toBe('A');
    expect(groupLetter(2)).toBe('C');
  });

  it('DIV-011 AC4: pinned places are kept, a seed skips a full group, and a seed with no place shows none', () => {
    // Group A has 2 places, both pinned: seed 1 goes to B, seed 2 to C.
    expect(seedGroups(2, [2, 2, 2], [2, 0, 0])).toEqual([1, 2]);
    expect(seedGroups(3, [1, 1], [1, 0])).toEqual([1, null, null]);
  });

  it('DIV-006 AC2: pinned, pre-assigned and pinned-group players are fixed; withdrawn ones are not counted', () => {
    const groups = [
      { pinned: false, members: [{ playerId: 'a', pinned: true, preAssigned: false }, { playerId: 'b', pinned: false, preAssigned: false }] },
      { pinned: true, members: [{ playerId: 'c', pinned: false, preAssigned: false }, { playerId: 'gone', pinned: true, preAssigned: false }] },
      { pinned: false, members: [{ playerId: 'd', pinned: false, preAssigned: true }] },
    ];
    const fixed = fixedPlaces(groups, new Set(['a', 'b', 'c', 'd']));
    expect([...fixed.ids].sort()).toEqual(['a', 'c', 'd']);
    expect(fixed.perGroup).toEqual([1, 1, 1]);
  });

  it('DIV-011 AC1: picking adds a seed at the end, picking again removes it, and the order moves by one place', () => {
    expect(toggleSeed([], 'a')).toEqual(['a']);
    expect(toggleSeed(['a', 'b'], 'a')).toEqual(['b']);
    expect(moveSeed(['a', 'b', 'c'], 'c', -1)).toEqual(['a', 'c', 'b']);
    expect(moveSeed(['a', 'b'], 'a', -1)).toEqual(['a', 'b']);
    expect(moveSeed(['a', 'b'], 'b', 1)).toEqual(['a', 'b']);
  });

  it('DIV-011 AC4: the start would refuse a pinned, unknown or repeated seed', () => {
    expect(seedsRefused(['a'], ['a', 'b'], [])).toBe(false);
    expect(seedsRefused(['a'], ['a', 'b'], ['a'])).toBe(true);
    expect(seedsRefused(['x'], ['a'], [])).toBe(true);
    expect(seedsRefused(['a', 'a'], ['a'], [])).toBe(true);
  });

  it('DIV-011 AC8: seeds picked over drawn groups redraw them, so the dialog warns; hand-placed players alone are no draw', () => {
    const drawn = [{ pinned: false, members: [{ playerId: 'a', pinned: false, preAssigned: false }] }];
    const placedOnly = [{ pinned: false, members: [{ playerId: 'a', pinned: false, preAssigned: true }] }];
    expect(isDrawn(drawn)).toBe(true);
    expect(isDrawn(placedOnly)).toBe(false);
    expect(redrawsGroups(1, drawn)).toBe(true);
    expect(redrawsGroups(0, drawn)).toBe(false);
    expect(redrawsGroups(1, placedOnly)).toBe(false);
    expect(redrawsGroups(2, [{ pinned: false, members: [] }])).toBe(false);
  });

  it('DIV-011 AC8: a start without seeds keeps every place over a drawn or fully placed division', () => {
    const drawn = [{ pinned: false, members: [{ playerId: 'a', pinned: false, preAssigned: false }] }];
    const placedAll = [{ pinned: false, members: [{ playerId: 'a', pinned: false, preAssigned: true }, { playerId: 'b', pinned: false, preAssigned: true }] }];
    expect(keepsEveryPlace(0, drawn, new Set(['a', 'b']))).toBe(true);
    expect(keepsEveryPlace(1, drawn, new Set(['a', 'b']))).toBe(false);
    expect(keepsEveryPlace(0, placedAll, new Set(['a', 'b']))).toBe(true);
    expect(keepsEveryPlace(0, placedAll, new Set(['a', 'b', 'c']))).toBe(false);
    expect(keepsEveryPlace(0, [], new Set())).toBe(false);
  });

  it('DIV-004 AC2: keep-and-fill keeps the existing groups and spreads the unplaced players over them', () => {
    // Three drawn groups holding 3, 2 and 3 players; 2 new players join: the count stays 3 and they fill the smallest.
    const plan = groupPlan(base, 10, [3, 2, 3], 3);
    expect(plan.sizes.length).toBe(3);
    expect(plan.sizes.reduce((a, b) => a + b, 0)).toBe(10);
    expect(plan.blocked).toBe(false);
    // keepAll counts every active member as kept.
    const fixed = fixedPlaces([{ pinned: false, members: [{ playerId: 'a', pinned: false, preAssigned: false }] }], new Set(['a']), true);
    expect(fixed.perGroup).toEqual([1]);
  });

  it('DIV-006 AC2: a pinned player in a group the new count removes blocks the start', () => {
    // 6 players make 2 groups at target 4 (rounded 1.5 → 2); a pin in a third group cannot stay.
    expect(groupPlan(base, 6, [0, 0, 1]).blocked).toBe(true);
    expect(groupPlan(base, 6, [1, 0]).blocked).toBe(false);
  });
});
