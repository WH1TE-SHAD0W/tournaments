import { describe, expect, it } from 'vitest';
import { compareDivisions, poolDivisionName, type ListedDivision } from './divisionNames';

describe('names and order of the categories of both pools (DIV-015 item 8)', () => {
  const d = (name: string, minAge: number, sexRule: ListedDivision['sexRule'], pool?: 'regular' | 'sstz'): ListedDivision => ({ name, minAge, sexRule, pool });

  it('DIV-015 AC8: an SSTZ category is named with its pool first; a normal one keeps its name', () => {
    expect(poolDivisionName('Muži', 'sstz')).toBe('SSTZ · Muži');
    expect(poolDivisionName('Muži', 'regular')).toBe('Muži');
    expect(poolDivisionName('Muži')).toBe('Muži');
  });

  it('DIV-015 AC8: the normal ones first, then the SSTZ ones, each by lower age, sex rule and name', () => {
    const list = [d('Deti', 0, 'any', 'sstz'), d('Ženy', 18, 'female'), d('Čakanka', 18, 'male'), d('Cech', 18, 'male'), d('Deti', 0, 'any'), d('Muži', 18, 'male', 'sstz')];
    expect(list.sort(compareDivisions).map((x) => poolDivisionName(x.name, x.pool))).toEqual(['Deti', 'Cech', 'Čakanka', 'Ženy', 'SSTZ · Deti', 'SSTZ · Muži']);
  });
});
