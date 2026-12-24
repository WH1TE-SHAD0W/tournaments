import { describe, expect, it } from 'vitest';
import { canDeleteDivision, divisionMonogram } from '../divisions-model';

describe('division card additions (#1115)', () => {
  it('DIV-003 AC1: the badge monogram follows the design: two letters, a letter and a number, or two initials', () => {
    expect(divisionMonogram('Deti')).toBe('DE');
    expect(divisionMonogram('Muži 18–35')).toBe('M18');
    expect(divisionMonogram('Muži 65+')).toBe('M65');
    expect(divisionMonogram('Ženy B')).toBe('ŽB');
    expect(divisionMonogram('Deti · Ženy')).toBe('DŽ');
    expect(divisionMonogram('  ')).toBe('K');
  });

  it('DIV-003 AC1: a division may be deleted only in the pool and only with no players at all', () => {
    const empty = { active: 0, eligible: 0, movable: [], everyone: 0 };
    expect(canDeleteDivision({ stage: 'pool' }, empty)).toBe(true);
    expect(canDeleteDivision({ stage: 'started' }, empty)).toBe(false);
    // A withdrawn player still counts: deleting would leave the player pointing at a removed division.
    expect(canDeleteDivision({ stage: 'pool' }, { active: 0, eligible: 0, movable: [], everyone: 1 })).toBe(false);
    expect(canDeleteDivision({ stage: 'pool' }, undefined)).toBe(false);
  });
});
