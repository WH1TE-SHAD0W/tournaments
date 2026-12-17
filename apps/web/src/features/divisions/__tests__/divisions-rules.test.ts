import { describe, it, expect } from 'vitest';
import { checkRule, isOpenEnd, ruleChange, OPEN_END_AGE, type RuleValues } from '../divisions-model';

const seen: RuleValues = { minAge: 18, maxAge: 35, sexRule: 'male' };

describe('DIV-001 AC2: the age range is checked the way the server checks it', () => {
  it('DIV-001 AC2: from above to is refused before sending, with the ageRange problem', () => {
    expect(checkRule({ minAge: '40', maxAge: '35', openEnd: false })).toBe('ageRange');
  });

  it('DIV-001 AC2: equal bounds are allowed (one-year division)', () => {
    expect(checkRule({ minAge: '35', maxAge: '35', openEnd: false })).toBeNull();
  });

  it('DIV-001 AC2: an age that is not a whole number from 0 to 120 is refused as ageInvalid', () => {
    expect(checkRule({ minAge: '', maxAge: '35', openEnd: false })).toBe('ageInvalid');
    expect(checkRule({ minAge: '6.5', maxAge: '35', openEnd: false })).toBe('ageInvalid');
    expect(checkRule({ minAge: '-1', maxAge: '35', openEnd: false })).toBe('ageInvalid');
    expect(checkRule({ minAge: '18', maxAge: '121', openEnd: false })).toBe('ageInvalid');
    expect(checkRule({ minAge: '18', maxAge: '', openEnd: false })).toBe('ageInvalid');
  });

  it('DIV-001 AC2: an open end is 120 and ignores the typed upper age', () => {
    expect(checkRule({ minAge: '66', maxAge: '', openEnd: true })).toBeNull();
    expect(checkRule({ minAge: '66', maxAge: 'abc', openEnd: true })).toBeNull();
    expect(checkRule({ minAge: '121', maxAge: '', openEnd: true })).toBe('ageInvalid');
  });
});

describe('DIV-001 AC2: a division with no upper limit is shown as open, never as a range ending at 120', () => {
  it('DIV-001 AC2: a stored maximum of 120 is an open end, 65 is not', () => {
    expect(OPEN_END_AGE).toBe(120);
    expect(isOpenEnd({ maxAge: 120 })).toBe(true);
    expect(isOpenEnd({ maxAge: 65 })).toBe(false);
  });
});

describe('DIV-001 AC2: a save sends only the fields the admin changed', () => {
  it('DIV-001 AC2: nothing changed sends no fields', () => {
    expect(ruleChange({ ...seen }, seen)).toEqual({});
  });

  it('DIV-001 AC2: a sex change alone sends only sexRule, so another admin\'s age change is not overwritten', () => {
    expect(ruleChange({ ...seen, sexRule: 'any' }, seen)).toEqual({ sexRule: 'any' });
  });

  it('DIV-001 AC2: an age change sends only the changed bound', () => {
    expect(ruleChange({ ...seen, maxAge: 40 }, seen)).toEqual({ maxAge: 40 });
    expect(ruleChange({ ...seen, minAge: 20, maxAge: 35 }, seen)).toEqual({ minAge: 20 });
  });
});
