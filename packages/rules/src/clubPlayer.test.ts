import { describe, expect, it } from 'vitest';
import { divisionAge } from './clubPlayer';
import { suggestSplit } from './divisions';

describe('divisionAge (ADM-018, DIV-001 AC7)', () => {
  it('DIV-001 AC7: a club player under 18 counts as 18; adults and other players keep their age', () => {
    expect(divisionAge(12, true)).toBe(18);
    expect(divisionAge(17, true)).toBe(18);
    expect(divisionAge(18, true)).toBe(18);
    expect(divisionAge(40, true)).toBe(40);
    expect(divisionAge(12, false)).toBe(12);
    expect(divisionAge(null, true)).toBeNull();
  });
});

describe('a club kid is placed in an adult division (ADM-018, DIV-001 AC6, DIV-004 AC3)', () => {
  const divisions = [
    { id: 'kids', name: 'Deti', minAge: 0, maxAge: 17, sex: 'any' as const },
    { id: 'm1835', name: 'Muži 18–35', minAge: 18, maxAge: 35, sex: 'male' as const },
    { id: 'm3665', name: 'Muži 36–65', minAge: 36, maxAge: 65, sex: 'male' as const },
    { id: 'women', name: 'Ženy', minAge: 18, sex: 'female' as const },
  ];
  const profile = (id: string, age: number, sex: 'male' | 'female', club: boolean) => ({ id, name: id, age: divisionAge(age, club)!, sex });

  it('DIV-001 AC6 / DIV-004 AC3: a club boy of 12 goes to the narrowest adult men range, a club girl to women, never 0–18', () => {
    const r = suggestSplit([profile('p1', 12, 'male', true), profile('p2', 15, 'female', true), profile('p3', 12, 'male', false)], divisions);
    expect(r.assignments.get('p1')).toBe('m1835');
    expect(r.assignments.get('p2')).toBe('women');
    expect(r.assignments.get('p3')).toBe('kids');
  });

  it('DIV-001 AC7: a club adult stays in the division their age fits', () => {
    const r = suggestSplit([profile('p4', 40, 'male', true)], divisions);
    expect(r.assignments.get('p4')).toBe('m3665');
  });

  it('DIV-001 AC7: with no adult division for their sex, a club kid fits no division', () => {
    const r = suggestSplit([profile('p5', 12, 'male', true)], [divisions[0]!]);
    expect(r.unplaced).toEqual(['p5']);
  });
});
