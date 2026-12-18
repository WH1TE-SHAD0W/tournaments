import { describe, expect, it } from 'vitest';
import { suggestSplit, DivisionRule, PlayerProfile } from './divisions';

describe('Division suggestion from age and sex rules (DIV-002 AC1, AC4)', () => {
  const defaultDivisions: readonly DivisionRule[] = [
    { id: 'kids', name: 'Kids', maxAge: 17, sex: 'any' },
    { id: 'men-18-35', name: 'Men 18–35', minAge: 18, maxAge: 35, sex: 'male' },
    { id: 'men-36-65', name: 'Men 36–65', minAge: 36, maxAge: 65, sex: 'male' },
    { id: 'men-65-plus', name: 'Men 65+', minAge: 66, sex: 'male' },
    { id: 'women', name: 'Women', minAge: 18, sex: 'female' },
  ];

  it('DIV-002 AC1: suggests a division for each player and flags unplaced players', () => {
    const players: readonly PlayerProfile[] = [
      { id: 'p1', name: 'Ján Novák', age: 15, sex: 'male' },
      { id: 'p2', name: 'Peter Horváth', age: 25, sex: 'male' },
      { id: 'p3', name: 'Mária Kováčová', age: 30, sex: 'female' },
      { id: 'p4', name: 'Oldtimer', age: 70, sex: 'male' },
      { id: 'p5', name: 'Baby', age: 2, sex: 'female' }, // Age 2 matches kids (maxAge 17)
    ];

    const result = suggestSplit(players, defaultDivisions);

    expect(result.assignments.get('p1')).toBe('kids');
    expect(result.assignments.get('p2')).toBe('men-18-35');
    expect(result.assignments.get('p3')).toBe('women');
    expect(result.assignments.get('p4')).toBe('men-65-plus');
    expect(result.assignments.get('p5')).toBe('kids');
    expect(result.unplaced).toHaveLength(0);

    expect(result.counts.get('kids')).toBe(2);
    expect(result.counts.get('men-18-35')).toBe(1);
    expect(result.counts.get('women')).toBe(1);
    expect(result.counts.get('men-65-plus')).toBe(1);
    expect(result.counts.get('men-36-65')).toBe(0);
  });

  it('DIV-002 AC4: flags divisions with fewer than 3 players', () => {
    const players: readonly PlayerProfile[] = [
      { id: 'p1', name: 'Ján Novák', age: 15, sex: 'male' },
      { id: 'p2', name: 'Peter Horváth', age: 25, sex: 'male' },
    ];

    const result = suggestSplit(players, defaultDivisions);

    // kids has 2 players, men-18-35 has 1 player -> both flagged (< 3)
    expect(result.flagged).toContain('kids');
    expect(result.flagged).toContain('men-18-35');
    expect(result.flagged).toContain('women');
    expect(result.flagged).toContain('men-36-65');
    expect(result.flagged).toContain('men-65-plus');
  });

  it('lists players matching no rule as unplaced', () => {
    // Divisions with strict rules leaving age 50 female unplaced
    const strictDivisions: readonly DivisionRule[] = [
      { id: 'kids', name: 'Kids', maxAge: 17, sex: 'any' },
      { id: 'men', name: 'Men', sex: 'male' },
    ];

    const players: readonly PlayerProfile[] = [
      { id: 'p1', name: 'Anna', age: 50, sex: 'female' },
    ];

    const result = suggestSplit(players, strictDivisions);
    expect(result.unplaced).toEqual(['p1']);
    expect(result.assignments.size).toBe(0);
  });
});

describe('Players who fit two divisions (DIV-002 AC5)', () => {
  const overlapping = [
    { id: 'm18-40', name: 'Muži 18–40', minAge: 18, maxAge: 40, sex: 'male' as const },
    { id: 'm30-50', name: 'Muži 30–50', minAge: 30, maxAge: 50, sex: 'male' as const },
    { id: 'm35-45', name: 'Muži 35–45', minAge: 35, maxAge: 45, sex: 'male' as const },
    { id: 'open', name: 'Otvorená', minAge: 18, sex: 'any' as const },
  ];
  const p = (id: string, age: number, sex: 'male' | 'female' = 'male') => ({ id, name: id, age, sex });

  it('DIV-002 AC5: a player who fits several divisions goes to the narrowest age range and is flagged', () => {
    const result = suggestSplit([p('a', 37), p('b', 32), p('c', 20), p('d', 60), p('e', 25, 'female')], overlapping);
    expect(result.assignments.get('a')).toBe('m35-45'); // fits all four; 10 years is the narrowest
    expect(result.assignments.get('b')).toBe('m30-50'); // 20 < 22 years
    expect(result.assignments.get('c')).toBe('m18-40'); // the open division has no upper bound
    expect(result.assignments.get('d')).toBe('open'); // fits only the open one
    expect(result.assignments.get('e')).toBe('open');
    expect(result.fitsTwo).toEqual(['a', 'b', 'c']);
  });

  it('DIV-002 AC5: on a tie in width, the division listed first wins', () => {
    const tied = [
      { id: 'x', name: 'X', minAge: 20, maxAge: 30, sex: 'any' as const },
      { id: 'y', name: 'Y', minAge: 25, maxAge: 35, sex: 'any' as const },
    ];
    const result = suggestSplit([p('a', 27)], tied);
    expect(result.assignments.get('a')).toBe('x');
    expect(result.fitsTwo).toEqual(['a']);
    expect(suggestSplit([p('a', 27)], [...tied].reverse()).assignments.get('a')).toBe('y');
  });

  it('DIV-002 AC5: with divisions edge to edge nobody is flagged', () => {
    const edge = [
      { id: 'k', name: 'Deti', maxAge: 17, sex: 'any' as const },
      { id: 'm1', name: 'Muži 18–35', minAge: 18, maxAge: 35, sex: 'male' as const },
      { id: 'm2', name: 'Muži 36–65', minAge: 36, maxAge: 65, sex: 'male' as const },
    ];
    const result = suggestSplit([p('a', 17), p('b', 18), p('c', 35), p('d', 36)], edge);
    expect(result.fitsTwo).toEqual([]);
    expect([...result.assignments.values()]).toEqual(['k', 'm1', 'm1', 'm2']);
  });
});
