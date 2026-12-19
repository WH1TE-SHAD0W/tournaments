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
  const order = ['win_pct', 'head_to_head', 'set_diff', 'point_diff'] as const;

  it('RUL-008 AC1: the default order is win percentage, head-to-head, set difference, point difference', () => {
    expect(standingsOf({}).tiebreakOrder).toEqual([...order]);
    expect(DEFAULT_STANDINGS.tiebreakOrder).toEqual([...order]);
  });

  it('RUL-008 AC2 Default: the earlier default order is shown as today\'s, and the next save writes it', () => {
    const earlier = standingsOf({ tiebreakOrder: ['matches_won', 'set_diff', 'point_diff', 'head_to_head'] });
    expect(earlier.tiebreakOrder).toEqual([...order]);
    expect(earlier.orderPartial).toBe(true);
    expect(standingsPatch(earlier, toStandingsForm(earlier))).toEqual({ tiebreakOrder: [...order] });
  });

  it('RUL-008 AC2 Default: a stored "matches won" is shown as win percentage in its place', () => {
    const moved = standingsOf({ tiebreakOrder: ['set_diff', 'matches_won', 'point_diff', 'head_to_head'] });
    expect(moved.tiebreakOrder).toEqual(['set_diff', 'win_pct', 'point_diff', 'head_to_head']);
    expect(moved.orderPartial).toBe(true);
  });

  it('RUL-008 AC2: a stored order that names only some criteria is shown in its stored order, the missing ones after it, and a save writes them all', () => {
    const partial = standingsOf({ tiebreakOrder: ['set_diff', 'point_diff'] });
    expect(partial.tiebreakOrder).toEqual(['set_diff', 'point_diff', 'win_pct', 'head_to_head']);
    expect(partial.orderPartial).toBe(true);
    expect(standingsPatch(partial, toStandingsForm(partial))).toEqual({ tiebreakOrder: [...partial.tiebreakOrder] });
    expect(standingsOf({ tiebreakOrder: [...order] }).orderPartial).toBe(false);
  });

  it('RUL-008 AC2: a repeated criterion is dropped, as the server does; a stored order with an unknown criterion shows the default', () => {
    const repeated = standingsOf({ tiebreakOrder: ['set_diff', 'set_diff', 'point_diff', 'head_to_head'] });
    expect(repeated.tiebreakOrder).toEqual(['set_diff', 'point_diff', 'head_to_head', 'win_pct']);
    expect(repeated.orderPartial).toBe(true);
    expect(standingsOf({ tiebreakOrder: ['admin_decision'] }).tiebreakOrder).toEqual([...order]);
    expect(standingsOf({ tiebreakOrder: ['admin_decision'] }).orderPartial).toBe(false);
  });

  it('RUL-008 AC2: a moved criterion swaps with its neighbour; a move past either end changes nothing', () => {
    expect(moveCriterion([...order], 1, -1)).toEqual(['head_to_head', 'win_pct', 'set_diff', 'point_diff']);
    expect(moveCriterion([...order], 2, 1)).toEqual(['win_pct', 'head_to_head', 'point_diff', 'set_diff']);
    expect(moveCriterion([...order], 0, -1)).toEqual([...order]);
    expect(moveCriterion([...order], 3, 1)).toEqual([...order]);
  });

  it('RUL-008 AC2: the form refuses an order that does not hold each criterion exactly once', () => {
    expect(checkStandingsForm(form({ tiebreakOrder: ['win_pct', 'win_pct', 'point_diff', 'head_to_head'] }))).toBe('orderInvalid');
    expect(checkStandingsForm(form({ tiebreakOrder: ['win_pct', 'set_diff', 'point_diff'] }))).toBe('orderInvalid');
    expect(checkStandingsForm(form({ tiebreakOrder: ['point_diff', 'set_diff', 'head_to_head', 'win_pct'] }))).toBeNull();
  });

  it('RUL-008 AC2: a changed order is sent whole; an unchanged one is not sent', () => {
    const next = ['set_diff', 'win_pct', 'head_to_head', 'point_diff'] as const;
    expect(standingsPatch(saved, form({ tiebreakOrder: [...next] }))).toEqual({ tiebreakOrder: [...next] });
    expect(standingsPatch(standingsOf({}), toStandingsForm(standingsOf({})))).toBeNull();
    expect(standingsPatch(saved, form({ tiebreakOrder: [...order] }))).toBeNull();
  });
});
