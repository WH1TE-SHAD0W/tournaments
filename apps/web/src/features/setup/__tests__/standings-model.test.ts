import { describe, it, expect } from 'vitest';
import {
  DEFAULT_STANDINGS,
  checkStandingsForm,
  moveCriterion,
  parsePoints,
  standingsOf,
  standingsPatch,
  toStandingsForm,
  type StandingsForm,
} from '../standings-model';

// Synthetic values only.
const saved = standingsOf({ standingsPoints: { winPoints: 3, playedLossPoints: 1, walkoverLossPoints: 0 } });
const form = (over: Partial<StandingsForm> = {}): StandingsForm => ({ ...toStandingsForm(saved), ...over });

describe('RUL-007: the points for a win, a played loss and a walkover loss', () => {
  it('RUL-007 AC1: the defaults are 2 for a win, 1 for a played loss and 0 for a walkover loss', () => {
    expect(standingsOf({})).toMatchObject({ winPoints: 2, playedLossPoints: 1, walkoverLossPoints: 0 });
    expect(DEFAULT_STANDINGS.winPoints).toBe(2);
  });

  it('RUL-007 AC2: the stored values are the tournament\'s own, and a broken stored value falls back to its default', () => {
    expect(saved).toMatchObject({ winPoints: 3, playedLossPoints: 1, walkoverLossPoints: 0 });
    expect(standingsOf({ standingsPoints: { winPoints: -4, playedLossPoints: 'x' } })).toMatchObject({ winPoints: 2, playedLossPoints: 1 });
  });

  it('RUL-007 AC2: the form accepts only whole numbers from 0, as the server does', () => {
    expect(parsePoints('0')).toBe(0);
    expect(parsePoints('10')).toBe(10);
    expect(parsePoints('-1')).toBeUndefined();
    expect(parsePoints('1.5')).toBeUndefined();
    expect(parsePoints('')).toBeUndefined();
    expect(checkStandingsForm(form({ playedLossPoints: '1.5' }))).toBe('pointsInvalid');
    expect(checkStandingsForm(form({ walkoverLossPoints: '0' }))).toBeNull();
  });

  it('RUL-007 AC2: a change sends only the points that differ', () => {
    expect(standingsPatch(saved, form({ winPoints: '2' }))).toEqual({ standingsPoints: { winPoints: 2 } });
    expect(standingsPatch(saved, form({ winPoints: '3', walkoverLossPoints: '1' }))).toEqual({ standingsPoints: { walkoverLossPoints: 1 } });
    expect(standingsPatch(saved, form())).toBeNull();
  });
});

describe('RUL-008: the order of the ranking criteria', () => {
  const order = ['standings_points', 'set_diff', 'point_diff', 'head_to_head', 'point_ratio', 'matches_won'] as const;

  it('RUL-008 AC1: the default order is standings points, set difference, point difference, head-to-head, points ratio, then matches won', () => {
    expect(standingsOf({}).tiebreakOrder).toEqual([...order]);
    expect(DEFAULT_STANDINGS.tiebreakOrder).toEqual([...order]);
  });

  it('RUL-008 AC2 Default: the earlier default order is shown as today\'s default, and the next save writes the full list', () => {
    const earlier = standingsOf({ tiebreakOrder: ['matches_won', 'set_diff', 'point_diff', 'head_to_head'] });
    expect(earlier.tiebreakOrder).toEqual([...order]);
    expect(earlier.orderPartial).toBe(true);
    expect(standingsPatch(earlier, toStandingsForm(earlier))).toEqual({ tiebreakOrder: [...order] });
  });

  it('RUL-008 AC2: a stored order that names only some criteria is shown in its stored order, the missing ones after it, and a save writes them all', () => {
    const partial = standingsOf({ tiebreakOrder: ['set_diff', 'head_to_head'] });
    expect(partial.tiebreakOrder).toEqual(['set_diff', 'head_to_head', 'standings_points', 'point_diff', 'point_ratio', 'matches_won']);
    expect(partial.orderPartial).toBe(true);
    expect(standingsPatch(partial, toStandingsForm(partial))).toEqual({ tiebreakOrder: [...partial.tiebreakOrder] });
    expect(standingsOf({ tiebreakOrder: [...order] }).orderPartial).toBe(false);
  });

  it('RUL-008 AC2: a stored order with an unknown or repeated criterion is not a valid order; the default is shown', () => {
    expect(standingsOf({ tiebreakOrder: ['set_diff', 'set_diff', 'point_diff', 'head_to_head'] }).tiebreakOrder).toEqual([...order]);
    expect(standingsOf({ tiebreakOrder: ['admin_decision'] }).tiebreakOrder).toEqual([...order]);
    expect(standingsOf({ tiebreakOrder: ['admin_decision'] }).orderPartial).toBe(false);
  });

  it('RUL-008 AC2: a moved criterion swaps with its neighbour; a move past either end changes nothing', () => {
    expect(moveCriterion([...order], 1, -1)).toEqual(['set_diff', 'standings_points', 'point_diff', 'head_to_head', 'point_ratio', 'matches_won']);
    expect(moveCriterion([...order], 5, -1)).toEqual(['standings_points', 'set_diff', 'point_diff', 'head_to_head', 'matches_won', 'point_ratio']);
    expect(moveCriterion([...order], 0, -1)).toEqual([...order]);
    expect(moveCriterion([...order], 5, 1)).toEqual([...order]);
  });

  it('RUL-008 AC2: the form refuses an order that does not hold each criterion exactly once', () => {
    expect(checkStandingsForm(form({ tiebreakOrder: ['standings_points', 'standings_points', 'point_diff', 'head_to_head', 'point_ratio', 'matches_won'] }))).toBe('orderInvalid');
    expect(checkStandingsForm(form({ tiebreakOrder: ['matches_won', 'set_diff', 'point_diff', 'head_to_head'] }))).toBe('orderInvalid');
    expect(checkStandingsForm(form({ tiebreakOrder: ['matches_won', 'head_to_head', 'point_ratio', 'point_diff', 'set_diff', 'standings_points'] }))).toBeNull();
  });

  it('RUL-008 AC2: a changed order is sent whole; an unchanged one is not sent', () => {
    const next = ['head_to_head', 'standings_points', 'set_diff', 'point_diff', 'point_ratio', 'matches_won'] as const;
    expect(standingsPatch(saved, form({ tiebreakOrder: [...next] }))).toEqual({ tiebreakOrder: [...next] });
    expect(standingsPatch(standingsOf({}), toStandingsForm(standingsOf({})))).toBeNull();
    expect(standingsPatch(saved, form({ tiebreakOrder: [...order] }))).toBeNull();
  });
});
