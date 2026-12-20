import { describe, expect, it } from 'vitest';
import { suggestSplit, type DivisionRule } from './divisions';

/** ADM-018 item 3: where a club player under 18 is counted, reassigned and started. Synthetic ids. */
const kid = (id: string, age: number, sex: 'male' | 'female', clubPlayer = true) => ({ id, name: id, age, sex, clubPlayer });

describe('a club kid is placed in an adult division only (ADM-018, DIV-001 AC6, AC7, DIV-004 AC3)', () => {
  const classic: DivisionRule[] = [
    { id: 'kids', name: 'Deti', minAge: 0, maxAge: 17, sex: 'any' },
    { id: 'm1835', name: 'Muži 18–35', minAge: 18, maxAge: 35, sex: 'male' },
    { id: 'm3665', name: 'Muži 36–65', minAge: 36, maxAge: 65, sex: 'male' },
    { id: 'women', name: 'Ženy', minAge: 18, sex: 'female' },
  ];

  it('DIV-001 AC7: a club boy of 12 goes to the narrowest men range that fits 18, a club girl to women; a non-club kid stays in 0–17', () => {
    const r = suggestSplit([kid('p1', 12, 'male'), kid('p2', 15, 'female'), kid('p3', 12, 'male', false)], classic);
    expect(r.assignments.get('p1')).toBe('m1835');
    expect(r.assignments.get('p2')).toBe('women');
    expect(r.assignments.get('p3')).toBe('kids');
  });

  it('DIV-001 AC7: a club adult stays in the division their age fits', () => {
    expect(suggestSplit([kid('p4', 40, 'male')], classic).assignments.get('p4')).toBe('m3665');
  });

  it('DIV-001 AC7: with the #1317 default 0–18 next to an adult range from 19, the club kid goes to 19–35 and never to 0–18', () => {
    const edge: DivisionRule[] = [
      { id: 'deti', name: 'Deti', minAge: 0, maxAge: 18, sex: 'any' },
      { id: 'm1935', name: 'Muži 19–35', minAge: 19, maxAge: 35, sex: 'male' },
      { id: 'm3665', name: 'Muži 36–65', minAge: 36, maxAge: 65, sex: 'male' },
      { id: 'women', name: 'Ženy', minAge: 19, sex: 'female' },
    ];
    const r = suggestSplit([kid('a', 12, 'male'), kid('b', 17, 'female'), kid('c', 12, 'male', false)], edge);
    expect(r.assignments.get('a')).toBe('m1935');
    expect(r.assignments.get('b')).toBe('women');
    expect(r.assignments.get('c')).toBe('deti');
  });

  it('DIV-001 AC7: a narrower 0–18 never wins over an open-ended women range, and an any-sex adult range counts', () => {
    const r = suggestSplit([kid('g', 14, 'female')], [{ id: 'deti', name: 'Deti', minAge: 0, maxAge: 18, sex: 'any' }, { id: 'women', name: 'Ženy', minAge: 18, sex: 'female' }]);
    expect(r.assignments.get('g')).toBe('women');
    const any = suggestSplit([kid('h', 14, 'male')], [{ id: 'deti', name: 'Deti', minAge: 0, maxAge: 18, sex: 'any' }, { id: 'open', name: 'Open', minAge: 19, sex: 'any' }]);
    expect(any.assignments.get('h')).toBe('open');
  });

  it('DIV-001 AC7: with only the default 0–18 division, a club kid fits no division', () => {
    const r = suggestSplit([kid('p5', 12, 'male')], [{ id: 'deti', name: 'Deti', minAge: 0, maxAge: 18, sex: 'any' }]);
    expect(r.unplaced).toEqual(['p5']);
  });
});
