import { describe, expect, it } from 'vitest';
import { clubShareWarnings } from './clubPlayer';
import { poolOfState, suggestSplit, type DivisionRule } from './divisions';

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

describe('each pool of players uses only its own categories (DIV-015)', () => {
  const both: DivisionRule[] = (['regular', 'sstz'] as const).flatMap((pool) => [
    { id: `${pool}-kids`, name: 'Deti', minAge: 0, maxAge: 17, sex: 'any' as const, pool },
    { id: `${pool}-men`, name: 'Muži', minAge: 18, maxAge: 35, sex: 'male' as const, pool },
  ]);

  it('DIV-015 AC1: only the state SSTZ is in the SSTZ pool; a club player is in the normal one', () => {
    expect((['off', 'club', 'sstz'] as const).map(poolOfState)).toEqual(['regular', 'regular', 'sstz']);
  });

  it('DIV-015 AC3, AC4: with the same ranges in both pools a normal child, a club child and an SSTZ child of 12 go to three places, and none fits two', () => {
    const r = suggestSplit([kid('normal', 12, 'male', false), kid('club', 12, 'male'), { ...kid('sstz', 12, 'male', false), pool: 'sstz' }], both);
    expect(Object.fromEntries(r.assignments)).toEqual({ normal: 'regular-kids', club: 'regular-men', sstz: 'sstz-kids' });
    expect(r.fitsTwo).toEqual([]);
  });

  it('DIV-015 AC6: without a category in their pool an SSTZ player is unplaced, and so is a normal player without theirs', () => {
    const sstz = { ...kid('s', 20, 'male', false), pool: 'sstz' as const };
    expect(suggestSplit([sstz], both.slice(0, 2)).unplaced).toEqual(['s']);
    expect(suggestSplit([kid('n', 20, 'male', false), kid('c', 12, 'male')], both.slice(2)).unplaced).toEqual(['n', 'c']);
  });
});

describe('the start confirmation warns over a quarter of club players (ADM-019 AC3, DIV-004 AC5)', () => {
  const warn = (sizes: number[], clubCount: number, placed: number[] = sizes.map(() => 0)) => clubShareWarnings({ sizes, clubCount, placedClubPerGroup: placed });

  it('ADM-019 AC3: a group of 4 or 5 is over from 2 placed club players, a group of 8 from 3', () => {
    expect(warn([4], 2, [1]).groups).toEqual([]);
    expect(warn([4], 2, [2]).groups).toEqual([0]);
    expect(warn([5], 2, [2]).groups).toEqual([0]);
    expect(warn([8], 3, [2]).groups).toEqual([]);
    expect(warn([8], 3, [3]).groups).toEqual([0]);
  });

  it('ADM-019 AC3: each planned group over the threshold is named by its index', () => {
    expect(warn([4, 4, 4], 5, [2, 0, 3]).groups).toEqual([0, 2]);
  });

  it('ADM-019 AC3: the division warning gives the club count and the sum of a quarter of each group, rounded down', () => {
    // Two groups of 5: a quarter rounded down is 1 each, so 3 club players cannot be spread under the threshold.
    expect(warn([5, 5], 3).division).toEqual({ clubCount: 3, limit: 2 });
    expect(warn([5, 5], 2).division).toBeNull();
    // Two groups of 8 hold 2 each.
    expect(warn([8, 8], 4).division).toBeNull();
    expect(warn([8, 8], 5).division).toEqual({ clubCount: 5, limit: 4 });
  });

  it('ADM-019 AC3: the check reads only the planned sizes and the placed players, and warns about nothing without groups', () => {
    // Nobody placed yet: no group warning, even when the division is over the limit.
    const none = warn([4, 4], 3);
    expect(none.groups).toEqual([]);
    expect(none.division).toEqual({ clubCount: 3, limit: 2 });
    // No planned group (nothing to start): nothing to warn about.
    expect(warn([], 4, [])).toEqual({ groups: [], division: null });
  });
});

describe('clubShareWarnings on the drawn groups of the groups board (ADM-019 item 3, after the draw, #1342)', () => {
  /** The board passes the real groups: each group's size and its count of club players. */
  const drawn = (groups: Array<[size: number, club: number]>) =>
    clubShareWarnings({
      sizes: groups.map(([size]) => size),
      clubCount: groups.reduce((sum, [, club]) => sum + club, 0),
      placedClubPerGroup: groups.map(([, club]) => club),
    });

  it('ADM-019 AC3: a drawn group of 4 is over from 2 club players, exactly a quarter (1 of 4) is not', () => {
    expect(drawn([[4, 2], [4, 1], [4, 0]]).groups).toEqual([0]);
    expect(drawn([[4, 1], [4, 1], [4, 1]]).groups).toEqual([]);
  });

  it('ADM-019 AC3: a drawn group of 8 is over from 3, at 2 (exactly a quarter) it is not; a group of 5 is over from 2', () => {
    expect(drawn([[8, 2], [5, 1]]).groups).toEqual([]);
    expect(drawn([[8, 3], [5, 2]]).groups).toEqual([0, 1]);
  });

  it('ADM-019 AC3: a swap that moves one club player out brings the group under the threshold', () => {
    expect(drawn([[4, 2], [4, 0]]).groups).toEqual([0]);
    expect(drawn([[4, 1], [4, 1]]).groups).toEqual([]);
  });

  it('ADM-019 AC3: on drawn groups the division limit comes only with a named group over the threshold', () => {
    const r = drawn([[4, 2], [4, 1]]);
    expect(r.division).toEqual({ clubCount: 3, limit: 2 });
    expect(r.groups.length).toBeGreaterThan(0);
  });

  it('ADM-019 AC3: an empty group counts no club players and is never over', () => {
    expect(drawn([[0, 0], [4, 1]]).groups).toEqual([]);
  });
});
