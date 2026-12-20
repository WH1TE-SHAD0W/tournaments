import { describe, it, expect } from 'vitest';
import {
  checkSizing,
  formatChange,
  GROUP_COUNT_MAX,
  GROUP_COUNT_MIN,
  GROUP_SIZE_MAX,
  GROUP_SIZE_MIN,
  groupPlan,
  isEmptyChange,
  rulesPatch,
  sizingChange,
  storedMode,
} from '../rules-model';

// #1116: the pure helpers behind a division's rules pop-up. Synthetic values only.

describe('DIV-005 AC1: the stored sizing decides the mode the pop-up opens in', () => {
  it('DIV-005 AC1: no group count (null or missing) means the target size decides', () => {
    expect(storedMode({ groupCount: null })).toBe('size');
    expect(storedMode({})).toBe('size');
  });

  it('DIV-005 AC1: a stored group count wins over the target size', () => {
    expect(storedMode({ groupCount: 3 })).toBe('count');
    expect(storedMode({ groupCount: 1 })).toBe('count');
  });
});

describe('DIV-005 AC1: the sizing field of the chosen mode is checked against its limits', () => {
  it('DIV-005 AC1: the limits are the server minimums and the design maximums (2-16, 1-24)', () => {
    expect([GROUP_SIZE_MIN, GROUP_SIZE_MAX, GROUP_COUNT_MIN, GROUP_COUNT_MAX]).toEqual([2, 16, 1, 24]);
  });

  it('DIV-005 AC1: a target size exactly at the limits passes, one over or under is refused', () => {
    expect(checkSizing('size', '2', '')).toBeNull();
    expect(checkSizing('size', '16', '')).toBeNull();
    expect(checkSizing('size', '1', '')).toBe('groupSize');
    expect(checkSizing('size', '17', '')).toBe('groupSize');
  });

  it('DIV-005 AC1: a group count exactly at the limits passes, one over or under is refused', () => {
    expect(checkSizing('count', '', '1')).toBeNull();
    expect(checkSizing('count', '', '24')).toBeNull();
    expect(checkSizing('count', '', '0')).toBe('groupCount');
    expect(checkSizing('count', '', '25')).toBe('groupCount');
  });

  it('DIV-005 AC1: empty, whitespace, fractions, signs, exponents and words are refused', () => {
    for (const text of ['', '   ', '2.5', '-3', '+3', '1e1', 'štyri', '0x4', '4 4']) {
      expect(checkSizing('size', text, '2')).toBe('groupSize');
      expect(checkSizing('count', '4', text)).toBe('groupCount');
    }
  });

  it('DIV-005 AC1: surrounding whitespace is trimmed and a leading zero is still a whole number', () => {
    expect(checkSizing('size', ' 5 ', '')).toBeNull();
    expect(checkSizing('count', '', '03')).toBeNull();
  });

  it('DIV-005 AC1: only the field of the chosen mode is checked', () => {
    expect(checkSizing('size', '4', 'nonsense')).toBeNull();
    expect(checkSizing('count', 'nonsense', '3')).toBeNull();
  });
});

describe('DIV-005 AC1: only the sizing that differs from the stored division is sent', () => {
  it('DIV-005 AC1: the same target size with no stored count sends nothing', () => {
    expect(sizingChange({ groupSize: 4, groupCount: null }, 'size', '4', '2')).toEqual({});
  });

  it('DIV-005 AC1: a missing stored size counts as the default 4', () => {
    expect(sizingChange({}, 'size', '4', '2')).toEqual({});
    expect(sizingChange({}, 'size', '5', '2')).toEqual({ groupSize: 5 });
  });

  it('DIV-005 AC1: a new target size is sent', () => {
    expect(sizingChange({ groupSize: 4, groupCount: null }, 'size', ' 6 ', '2')).toEqual({ groupSize: 6 });
  });

  it('DIV-005 AC1: switching back from a count to the target size clears the count with null', () => {
    expect(sizingChange({ groupSize: 4, groupCount: 3 }, 'size', '4', '3')).toEqual({ groupCount: null });
    expect(sizingChange({ groupSize: 4, groupCount: 3 }, 'size', '5', '3')).toEqual({ groupSize: 5, groupCount: null });
  });

  it('DIV-005 AC1: a new group count is sent and the target size is left alone', () => {
    expect(sizingChange({ groupSize: 4, groupCount: null }, 'count', '9', '3')).toEqual({ groupCount: 3 });
    expect(sizingChange({ groupSize: 4, groupCount: 2 }, 'count', '4', '3')).toEqual({ groupCount: 3 });
  });

  it('DIV-005 AC1: the same stored group count sends nothing', () => {
    expect(sizingChange({ groupSize: 4, groupCount: 3 }, 'count', '4', '3')).toEqual({});
  });
});

describe('DIV-005 AC1 and RUL-005: the preview plan follows the rules package', () => {
  it('DIV-005 AC1: 14 players at target size 4 give 4 · 4 · 3 · 3 and 18 group matches', () => {
    expect(groupPlan(14, 'size', '4', '2', null)).toEqual({ sizes: [4, 4, 3, 3], matches: 18 });
  });

  it('DIV-005 AC1: 14 players in 3 groups give 5 · 5 · 4 and 26 group matches (odd groups count no byes)', () => {
    expect(groupPlan(14, 'count', '4', '3', null)).toEqual({ sizes: [5, 5, 4], matches: 26 });
  });

  it('DIV-005 AC1: 7 players in 2 groups give 4 · 3 and 9 matches', () => {
    expect(groupPlan(7, 'count', '4', '2', null)).toEqual({ sizes: [4, 3], matches: 9 });
  });

  it('DIV-005 AC1: an invalid input gives no plan', () => {
    expect(groupPlan(14, 'size', '1', '2', null)).toBeNull();
    expect(groupPlan(14, 'count', '4', '', null)).toBeNull();
  });

  it('DIV-005 AC1: no players give no groups and no matches', () => {
    expect(groupPlan(0, 'size', '4', '2', null)).toEqual({ sizes: [], matches: 0 });
  });

  it('DIV-005 AC3: a small division that chose one group is one group whatever the sizing says', () => {
    expect(groupPlan(5, 'count', '4', '3', 'one_group')).toEqual({ sizes: [5], matches: 10 });
  });

  it('DIV-005 AC3 (#1321): under 6 players the plan is always one group, with no choice or a stored straight_to_bracket', () => {
    expect(groupPlan(5, 'count', '4', '2', null)).toEqual({ sizes: [5], matches: 10 });
    expect(groupPlan(4, 'size', '2', '2', 'straight_to_bracket')).toEqual({ sizes: [4], matches: 6 });
  });

  it('DIV-005 AC3: the one-group choice does not apply once the division has 6 or more players', () => {
    expect(groupPlan(8, 'size', '4', '2', 'one_group')).toEqual({ sizes: [4, 4], matches: 12 });
  });
});

describe('DIV-010 AC2: only the best-of values the admin changed are kept', () => {
  it('DIV-010 AC2: a value equal to the division own value is not a change', () => {
    expect(formatChange({ bestOfOverrides: { group: 5 } }, { group: 5 })).toEqual({});
  });

  it('DIV-010 AC2: a new group or row value is a change; an untouched key is not', () => {
    expect(formatChange({ bestOfOverrides: { playoffRows: { final: 7 } } }, { group: 5, final: 7 })).toEqual({ group: 5 });
    expect(formatChange({ bestOfOverrides: {} }, { semiFinal: 7 })).toEqual({ semiFinal: 7 });
  });

  it('DIV-010 AC2: going back to "as the tournament" is a change to null', () => {
    expect(formatChange({ bestOfOverrides: { group: 7 } }, { group: null })).toEqual({ group: null });
  });

  it('DIV-010 AC2: null and missing overrides are read as no own values', () => {
    expect(formatChange({ bestOfOverrides: undefined }, { group: null })).toEqual({});
  });
});

describe('DIV-010 AC2 and DIV-005 AC1: one save builds one PATCH body', () => {
  it('DIV-005 AC1: an empty change is empty, also with an empty format', () => {
    expect(isEmptyChange({})).toBe(true);
    expect(isEmptyChange({ format: {} })).toBe(true);
    expect(isEmptyChange({ minAge: undefined, format: {} })).toBe(true);
  });

  it('DIV-005 AC1: clearing the group count (null) is a change, not an empty one', () => {
    expect(isEmptyChange({ groupCount: null })).toBe(false);
    expect(isEmptyChange({ format: { group: 5 } })).toBe(false);
  });

  it('DIV-005 AC1: the body keeps groupCount null and drops undefined fields', () => {
    expect(rulesPatch({ groupCount: null, groupSize: undefined, maxAge: 15 }, {})).toEqual({ groupCount: null, maxAge: 15 });
  });

  it('DIV-010 AC2: without a format change no bestOfOverrides is sent', () => {
    expect(rulesPatch({ groupSize: 5, format: {} }, { group: 7 })).toEqual({ groupSize: 5 });
  });

  it('DIV-010 AC2: a format change sends the whole overrides as JSON text and keeps every other stored key', () => {
    const body = rulesPatch({ format: { group: 5 } }, { playoffRows: { final: 7, roundOf64: 5 }, playoff: 5 });
    expect(typeof body.bestOfOverrides).toBe('string');
    expect(JSON.parse(body.bestOfOverrides as string)).toEqual({ group: 5, playoff: 5, playoffRows: { final: 7, roundOf64: 5 } });
  });

  it('DIV-010 AC2: going back to "as the tournament" removes the key, and the last row removes playoffRows', () => {
    const body = rulesPatch({ format: { group: null, final: null } }, { group: 7, playoffRows: { final: 7 } });
    expect(JSON.parse(body.bestOfOverrides as string)).toEqual({});
  });
});
