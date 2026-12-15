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
