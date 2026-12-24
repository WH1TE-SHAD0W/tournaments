import { describe, expect, it } from 'vitest';
import type { AdminDivision } from '../divisions-model';
import {
  ageAtPointer,
  agePercent,
  axisTicks,
  buildHistogram,
  countByRange,
  coverage,
  nextPhaseMoves,
  phasesOf,
  phaseStats,
  placeByRange,
  playersOfPhase,
  sharePool,
  coveringDivisions,
  densityPaths,
  divisionColour,
  placeBlocks,
  sharePercent,
  usesDualLanes,
} from '../timeline-model';

// Synthetic divisions only (the server's defaults, #272).
function division(id: string, minAge: number, maxAge: number, sexRule: AdminDivision['sexRule'], stage: AdminDivision['stage'] = 'pool'): AdminDivision {
  return { id, name: id, minAge, maxAge, sexRule, stage };
}
const defaults = [
  division('deti', 0, 17, 'any'),
  division('muzi-18', 18, 35, 'male'),
  division('muzi-36', 36, 65, 'male'),
  division('muzi-66', 66, 120, 'male'),
  division('zeny', 18, 120, 'female'),
];

describe('age timeline model (#1111)', () => {
  it('DIV-001 AC4: places one block per division on its lane, clipped to the visible axis', () => {
    const blocks = placeBlocks(defaults, 100);
    expect(blocks.map((block) => [block.division.id, block.lane])).toEqual([
      ['deti', 'all'],
      ['muzi-18', 'M'],
      ['zeny', 'F'],
      ['muzi-36', 'M'],
      ['muzi-66', 'M'],
    ]);
    const deti = blocks[0]!;
    expect(deti.leftPct).toBe(0);
    expect(deti.widthPct).toBeCloseTo((18 / 101) * 100);
    // 66–120 is clipped to 66–100 on a 100 axis and reaches its end.
    const top = blocks.find((block) => block.division.id === 'muzi-66')!;
    expect(top.leftPct).toBeCloseTo(agePercent(66, 100));
    expect(top.widthPct).toBeCloseTo((35 / 101) * 100);
    expect(top.reachesEnd).toBe(true);
    expect(deti.reachesEnd).toBe(false);
  });

  it('DIV-001 AC4: while an edge is dragged the blocks keep the order of the saved ranges, drawn at the previewed ones (#1304)', () => {
    const saved = [division('chlapci', 0, 17, 'male'), division('dievcata', 0, 17, 'female'), division('dospeli', 18, 120, 'any')];
    // The men's lower age dragged from 0 to 3 passes the women's 0: by its own ranges the order would flip.
    const preview = [division('chlapci', 3, 17, 'male'), saved[1]!, saved[2]!];
    expect(placeBlocks(preview, 100).map((block) => block.division.id)).toEqual(['dievcata', 'chlapci', 'dospeli']);
    const blocks = placeBlocks(preview, 100, saved);
    expect(blocks.map((block) => block.division.id)).toEqual(['chlapci', 'dievcata', 'dospeli']);
    expect(blocks[0]!.leftPct).toBeCloseTo(agePercent(3, 100));
    // A division the saved ranges do not hold is ordered by its own range.
    expect(placeBlocks([division('nova', 50, 60, 'any'), ...saved], 100, saved).map((block) => block.division.id)).toEqual([
      'chlapci',
      'dievcata',
      'dospeli',
      'nova',
    ]);
  });

  it('DIV-001 AC4: a division that starts above the axis is not drawn', () => {
    expect(placeBlocks([division('a', 70, 90, 'any')], 60)).toEqual([]);
  });

  it('DIV-003 AC1: a division that has left the pool is drawn locked', () => {
    const blocks = placeBlocks([division('a', 0, 17, 'any', 'started'), division('b', 18, 120, 'any')], 100);
    expect(blocks.map((block) => block.locked)).toEqual([true, false]);
  });

  it('DIV-001 AC4: two lanes as soon as one division is for one sex only', () => {
    expect(usesDualLanes(defaults)).toBe(true);
    expect(usesDualLanes([division('a', 0, 120, 'any')])).toBe(false);
  });

  it('DIV-002 AC1: the histogram counts active players with a known age, per year and sex, with a running total', () => {
    const histogram = buildHistogram(
      [
        { age: 12, sex: 'M', status: 'active' },
        { age: 12, sex: 'F', status: 'active' },
        { age: 30, sex: 'M', status: 'active' },
        { age: 30, sex: 'M', status: 'withdrawn' },
        { age: 40, sex: 'F', status: 'waitlist' },
        { age: null, sex: 'M', status: 'active' },
        { age: 105, sex: 'other', status: 'active' },
      ],
      100,
    );
    expect(histogram.total).toBe(4);
    expect(histogram.bins).toHaveLength(101);
    expect(histogram.bins[12]).toEqual({ age: 12, count: 2, countM: 1, countF: 1, cumulative: 2 });
    expect(histogram.bins[30]).toMatchObject({ count: 1, countM: 1, cumulative: 3 });
    expect(histogram.bins[40]!.count).toBe(0);
    // An age above the axis goes into the last bin; a sex other than M or F is only in the total.
    expect(histogram.bins[100]).toMatchObject({ count: 1, countM: 0, countF: 0, cumulative: 4 });
    expect(histogram.maxBin).toBe(2);
  });

  it('DIV-002 AC1: the density line is a weighted average over ±2 years and its paths fit the view box', () => {
    const histogram = buildHistogram([{ age: 2, sex: 'M', status: 'active' }], 4);
    // At age 2 every neighbour exists: 3 / (1 + 2 + 3 + 2 + 1).
    expect(histogram.smooth[2]).toBeCloseTo(3 / 9);
    // At age 0 only ages 0–2 exist: 1 / (3 + 2 + 1).
    expect(histogram.smooth[0]).toBeCloseTo(1 / 6);
    const { line, area } = densityPaths(histogram);
    expect(line.startsWith('M 100.0,')).toBe(true);
    expect(area.endsWith('L 900.0,100 L 100.0,100 Z')).toBe(true);
    expect(densityPaths({ smooth: [], maxSmooth: 0.5 })).toEqual({ line: '', area: '' });
  });

  it('DIV-002 AC1: an empty pool gives an empty histogram without dividing by zero', () => {
    const histogram = buildHistogram([], 60);
    expect(histogram.total).toBe(0);
    expect(histogram.maxBin).toBe(1);
    expect(histogram.maxSmooth).toBe(0.5);
  });

  it('DIV-001 AC5: the defaults leave no gap and no overlap on either lane', () => {
    expect(coverage(defaults, 100)).toEqual({ gaps: [], overlaps: [] });
  });

  it('DIV-001 AC5: finds the ages of each sex that no division covers', () => {
    const divisions = [division('deti', 0, 15, 'any'), division('muzi', 20, 120, 'male'), division('zeny', 18, 60, 'female')];
    expect(coverage(divisions, 100).gaps).toEqual([
      { lane: 'M', start: 16, end: 19 },
      { lane: 'F', start: 16, end: 17 },
      { lane: 'F', start: 61, end: 100 },
    ]);
  });

  it('DIV-001 AC5: with one lane the gaps are found on the one row', () => {
    expect(coverage([division('a', 5, 40, 'any')], 60).gaps).toEqual([
      { lane: 'all', start: 0, end: 4 },
      { lane: 'all', start: 41, end: 60 },
    ]);
  });

  it('DIV-001 AC4: finds overlapping ages per sex', () => {
    const divisions = [division('a', 0, 20, 'any'), division('b', 18, 120, 'male'), division('c', 21, 120, 'female')];
    expect(coverage(divisions, 100).overlaps).toEqual([{ lane: 'M', start: 18, end: 20 }]);
  });

  it('DIV-001 AC4: the tooltip names every division covering the age', () => {
    expect(coveringDivisions(defaults, 17).map((d) => d.id)).toEqual(['deti']);
    expect(coveringDivisions(defaults, 40).map((d) => d.id)).toEqual(['muzi-36', 'zeny']);
    expect(coveringDivisions([division('a', 0, 10, 'any')], 11)).toEqual([]);
  });

  it('DIV-001 AC4: ticks every 5 years up to 60 and every 10 above, ending on the max age', () => {
    expect(axisTicks(60)).toEqual([0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60]);
    expect(axisTicks(90)).toEqual([0, 10, 20, 30, 40, 50, 60, 70, 80, 90]);
    expect(axisTicks(120).at(-1)).toBe(120);
  });

  it('DIV-001 AC4: the pointer maps to an age slot inside the axis', () => {
    expect(ageAtPointer(0, 1010, 100)).toBe(0);
    expect(ageAtPointer(15, 1010, 100)).toBe(1);
    expect(ageAtPointer(5000, 1010, 100)).toBe(100);
    expect(ageAtPointer(-5, 1010, 100)).toBe(0);
    expect(ageAtPointer(10, 0, 100)).toBe(0);
  });

  it('DIV-002 AC1: a share is a whole percent of the pool, 0 for an empty pool', () => {
    expect(sharePercent(7, 70)).toBe(10);
    expect(sharePercent(1, 3)).toBe(33);
    expect(sharePercent(3, 0)).toBe(0);
  });

  it('DIV-001 AC4: division colours are theme variables by list place, repeating after eight', () => {
    expect(divisionColour(0)).toBe('var(--division-1)');
    expect(divisionColour(7)).toBe('var(--division-8)');
    expect(divisionColour(8)).toBe('var(--division-1)');
  });
});

describe('countByRange: a division counts the players its age range shows', () => {
  const player = (id: string, age: number | null, sex: string | null, divisionId: string | null = null, status = 'active') => ({ id, age, sex, divisionId, status, arrived: true });

  it('DIV-001 AC7: counts active players by age and sex, whatever division they are stored in', () => {
    const divisions = [division('boys', 0, 9, 'male'), division('girls', 0, 9, 'female'), division('kids', 10, 23, 'any')];
    const players = [
      player('a', 5, 'M'),
      player('b', 8, 'M', 'kids'),
      player('c', 9, 'F', null),
      player('d', 12, 'F', null),
      player('e', 23, 'M', 'boys'),
      player('f', 15, 'M', null, 'withdrawn'),
      player('g', 40, 'M', null),
    ];
    const counts = countByRange(divisions, players);
    expect(Object.fromEntries(counts)).toEqual({ boys: 2, girls: 1, kids: 2 });
  });

  it('DIV-001 AC7: a player who fits two pool divisions counts once, in the narrowest', () => {
    const counts = countByRange([division('wide', 10, 40, 'any'), division('narrow', 18, 20, 'any')], [player('a', 19, 'M'), player('b', 30, 'F')]);
    expect(Object.fromEntries(counts)).toEqual({ wide: 1, narrow: 1 });
  });

  it('DIV-001 AC7: a tie between two equally narrow ranges goes to the division first by name', () => {
    const counts = countByRange([division('z', 10, 20, 'any'), division('a', 10, 20, 'any')].map((d, i) => ({ ...d, name: i === 0 ? 'Zelení' : 'Červení' })), [player('p', 15, 'F')]);
    expect(Object.fromEntries(counts)).toEqual({ z: 0, a: 1 });
  });

  it('DIV-001 AC7: a started division keeps its own players and takes nobody by age', () => {
    const divisions = [division('started', 10, 20, 'any', 'started'), division('open', 10, 20, 'any')];
    const counts = countByRange(divisions, [player('a', 12, 'M', 'started'), player('b', 12, 'M', null)]);
    expect(Object.fromEntries(counts)).toEqual({ started: 1, open: 1 });
  });

  it('DIV-001 AC7: a player who did not state their sex counts only in a division for any sex, wherever they are stored', () => {
    const divisions = [division('deti', 0, 17, 'any'), division('zeny', 0, 99, 'female'), division('muzi', 18, 99, 'male')];
    const counts = countByRange(divisions, [player('p1', 10, 'other'), player('p2', 12, 'other', 'zeny'), player('p3', 30, 'other'), player('p4', 30, 'other', 'muzi')]);
    // p3 fits nothing and is Nepriradený; p4 fits nothing and counts where stored, as the start keeps them.
    expect([counts.get('deti'), counts.get('zeny'), counts.get('muzi')]).toEqual([2, 0, 1]);
  });

  it('DIV-001 AC7: a player without an age or sex is counted in the division they are stored in', () => {
    const counts = countByRange([division('kids', 0, 17, 'any')], [player('a', null, 'M', 'kids'), player('b', 10, null, 'kids'), player('c', null, null, null)]);
    expect(counts.get('kids')).toBe(2);
  });
});

describe('DIV-001 AC7 and DIV-012 (#1317): the count is the start set, per phase', () => {
  type P = { id: string; age: number | null; sex: string | null; divisionId: string | null; status: string; phase?: number; divisionManual?: boolean; inGroup?: boolean; arrived: boolean };
  const player = (id: string, age: number | null, sex: string | null, divisionId: string | null = null, extra: Partial<P> = {}): P => ({ id, age, sex, divisionId, status: 'active', arrived: true, ...extra });
  const inPhase = (d: AdminDivision, phase: number) => ({ ...d, phase });

  it('DIV-001 AC7: a player the admin moved by hand counts in the division they are in, not the one they fit', () => {
    const divisions = [division('kids', 0, 17, 'any'), division('adults', 18, 120, 'any')];
    const counts = countByRange(divisions, [player('a', 10, 'M', 'adults', { divisionManual: true }), player('b', 10, 'F', 'adults')]);
    expect(Object.fromEntries(counts)).toEqual({ kids: 1, adults: 1 });
  });

  it('DIV-001 AC7: a stored player who fits no pool division of the phase counts where stored; an unstored one counts nowhere', () => {
    const divisions = [division('kids', 0, 12, 'any'), division('teens', 13, 17, 'any')];
    const placed = placeByRange(divisions, [player('a', 40, 'M', 'teens'), player('b', 40, 'F', null)]);
    expect(placed.get('a')).toBe('teens');
    expect(placed.get('b')).toBeNull();
  });

  it('DIV-001 AC7, DIV-012 item 4: a player counts only in a pool division of their own phase', () => {
    const divisions = [inPhase(division('kids-1', 0, 17, 'any', 'started'), 1), inPhase(division('kids-2', 0, 17, 'any'), 2)];
    const players = [player('late', 10, 'M', null, { phase: 2 }), player('old', 10, 'F', null, { phase: 1 }), player('held', 10, 'M', 'kids-1', { phase: 1 })];
    const placed = placeByRange(divisions, players);
    // A phase-1 player in no division has no pool division of phase 1 to fit: Nepriradení.
    expect(Object.fromEntries(placed)).toEqual({ late: 'kids-2', old: null, held: 'kids-1' });
    expect(Object.fromEntries(countByRange(divisions, players))).toEqual({ 'kids-1': 1, 'kids-2': 1 });
  });

  it('DIV-001 AC7: a stored player of a pool division takes that division\'s phase, so another phase\'s ranges never take them', () => {
    const divisions = [inPhase(division('a-1', 0, 17, 'any'), 1), inPhase(division('a-2', 0, 9, 'any'), 2)];
    expect(placeByRange(divisions, [player('p', 5, 'M', 'a-1', { phase: 1 })]).get('p')).toBe('a-1');
  });

  it('DIV-012 AC2: the counts: Priradení in a pool division by the rule, Hrajú in a started one, Nepriradení nowhere; they sum to Registrovaní', () => {
    const divisions = [division('kids', 0, 17, 'any'), division('men', 18, 120, 'male', 'group_stage')];
    const players = [
      player('a', 10, 'M', null),
      player('b', 12, 'F', 'kids'),
      player('c', 30, 'M', 'men'),
      player('d', 40, 'F', null),
      player('e', null, null, null),
      player('w', 10, 'M', null, { status: 'withdrawn' }),
    ];
    const stats = phaseStats(divisions, players);
    expect(stats).toEqual({ registered: 5, assigned: 2, playing: 1, unassigned: 2, absent: 0 });
    expect(stats.assigned + stats.playing + stats.unassigned).toBe(stats.registered);
  });

  it('DIV-012 AC2 (#1478): Neprítomní is a count of its own and the five numbers add up', () => {
    const divisions = [division('kids', 0, 17, 'any'), division('men', 18, 120, 'male', 'started')];
    const away = { arrived: false };
    const players = [
      player('a', 10, 'M', null),
      player('b', 10, 'M', null, away), // would fit kids
      player('c', 12, 'F', 'kids', { ...away, divisionManual: true }),
      player('d', 12, 'F', 'kids', { ...away, inGroup: true }),
      player('e', 40, 'F', null),
      player('f', 40, 'F', null, away), // fits nothing
      player('g', 30, 'M', 'men'),
      player('h', 30, 'M', 'men', away), // the mark was taken back after the start: still playing
      player('w', 10, 'M', null, { ...away, status: 'withdrawn' }),
    ];
    const stats = phaseStats(divisions, players);
    expect(stats).toEqual({ registered: 8, assigned: 1, playing: 2, unassigned: 1, absent: 4 });
    expect(stats.assigned + stats.playing + stats.unassigned + stats.absent).toBe(stats.registered);
    expect(Object.fromEntries(countByRange(divisions, players))).toEqual({ kids: 1, men: 2 });
    // The share of a card is of the same players: present, or already playing.
    expect(sharePool(divisions, players)).toBe(4);
    // DIV-012 item 3 is unchanged: players who are not present move to the next phase too.
    expect(nextPhaseMoves(divisions, players)).toEqual({ players: 6, divisions: 1 });
  });

  it('DIV-001 Default (#1476): the density line keeps every active player, present or not', () => {
    expect(buildHistogram([player('a', 10, 'M'), player('b', 10, 'M', null, { arrived: false })], 60).total).toBe(2);
  });

  it('DIV-012 AC3: the next phase moves every active player in no division or a pool division, and every pool division', () => {
    const divisions = [division('kids', 0, 17, 'any'), division('men', 18, 120, 'male', 'started')];
    const players = [player('a', 10, 'M', null), player('b', 12, 'F', 'kids'), player('c', 30, 'M', 'men'), player('w', 10, 'M', null, { status: 'withdrawn' })];
    expect(nextPhaseMoves(divisions, players)).toEqual({ players: 2, divisions: 1 });
    expect(nextPhaseMoves([division('men', 18, 120, 'male', 'started')], [player('c', 30, 'M', 'men')])).toEqual({ players: 0, divisions: 0 });
  });

  it('DIV-001 AC7: a player placed in a group of a pool division counts there, like the start set on the server', () => {
    const divisions = [division('young', 0, 12, 'any'), division('teen', 13, 17, 'any')];
    const players = [player('a', 9, 'M', 'teen', { inGroup: true }), player('b', 9, 'M', 'teen')];
    const counts = countByRange(divisions, players);
    expect(counts.get('teen')).toBe(1);
    expect(counts.get('young')).toBe(1);
  });

  it('DIV-012 AC3: the phase a new phase names counts players of any status, as the server does', () => {
    expect(phasesOf([division('k', 0, 17, 'any')], [player('w', 10, 'M', null, { status: 'withdrawn', phase: 2 })])).toEqual([1, 2]);
  });

  it('DIV-012 AC4: the phases are stacked from 1, and a phase reads its own divisions\' players and its own unstored players', () => {
    const divisions = [inPhase(division('k1', 0, 17, 'any', 'started'), 1), inPhase(division('k2', 0, 17, 'any'), 2)];
    const players = [player('a', 10, 'M', 'k1', { phase: 1 }), player('b', 10, 'M', null, { phase: 2 }), player('c', 10, 'M', 'k2', { phase: 2 })];
    expect(phasesOf(divisions, players)).toEqual([1, 2]);
    expect(phasesOf([], [])).toEqual([1]);
    expect(playersOfPhase(1, divisions, players).map((p) => p.id)).toEqual(['a']);
    expect(playersOfPhase(2, divisions, players).map((p) => p.id)).toEqual(['b', 'c']);
  });
});

describe('countByRange: a club kid counts in an adult division (ADM-018)', () => {
  it('DIV-001 AC7: a club player under 18 counts in the narrowest adult range of their sex, never 0–18; a club adult by age', () => {
    const divisions = [division('kids', 0, 17, 'any'), division('men', 18, 35, 'male'), division('men-mid', 36, 65, 'male'), division('women', 18, 120, 'female')];
    const players = [
      { id: 'a', age: 12, sex: 'M', divisionId: null, status: 'active', clubPlayer: true, arrived: true },
      { id: 'b', age: 15, sex: 'F', divisionId: 'kids', status: 'active', clubPlayer: true, arrived: true },
      { id: 'c', age: 12, sex: 'M', divisionId: null, status: 'active', clubPlayer: false, arrived: true },
      { id: 'd', age: 40, sex: 'M', divisionId: null, status: 'active', clubPlayer: true, arrived: true },
    ];
    expect(Object.fromEntries(countByRange(divisions, players))).toEqual({ kids: 1, men: 1, 'men-mid': 1, women: 1 });
  });

  it('DIV-001 AC7: with the default 0–18 next to adult ranges from 19, a club kid counts in 19–35, never in 0–18', () => {
    const divisions = [division('deti', 0, 18, 'any'), division('men', 19, 35, 'male'), division('women', 19, 120, 'female')];
    const players = [
      { id: 'a', age: 12, sex: 'M', divisionId: 'deti', status: 'active', clubPlayer: true, arrived: true },
      { id: 'b', age: 17, sex: 'F', divisionId: null, status: 'active', clubPlayer: true, arrived: true },
      { id: 'c', age: 12, sex: 'M', divisionId: null, status: 'active', clubPlayer: false, arrived: true },
    ];
    expect(Object.fromEntries(countByRange(divisions, players))).toEqual({ deti: 1, men: 1, women: 1 });
  });
});
