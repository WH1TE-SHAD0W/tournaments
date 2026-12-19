import { describe, expect, it } from 'vitest';
import type { AdminDivision } from '../divisions-model';
import {
  applyRanges,
  closeGaps,
  edgeMove,
  freeEdgeMove,
  linkedEdgeMove,
  planAgeMerge,
  planAgeSplit,
  planGapDivision,
  planSexMerge,
  planSexSplit,
  rangeName,
  rangeSteps,
  rightAgeNeighbour,
  sexPartner,
  uniqueName,
  type SplitPlayer,
} from '../timeline-edit-model';

// Synthetic divisions (the server's defaults, #272) and made-up player ids.
function division(id: string, name: string, minAge: number, maxAge: number, sexRule: AdminDivision['sexRule'], stage: AdminDivision['stage'] = 'pool'): AdminDivision {
  return { id, name, minAge, maxAge, sexRule, stage };
}
const deti = division('deti', 'Deti', 0, 17, 'any');
const muzi18 = division('m18', 'Muži 18–35', 18, 35, 'male');
const muzi36 = division('m36', 'Muži 36–65', 36, 65, 'male');
const muzi66 = division('m66', 'Muži 65+', 66, 120, 'male');
const zeny = division('zeny', 'Ženy', 18, 120, 'female');
const defaults = [deti, muzi18, muzi36, muzi66, zeny];
const words = { men: 'Muži', women: 'Ženy', division: 'Kategória', mixed: 'Spoločná' };

function player(n: number, divisionId: string, age: number | null, sex: string | null, status = 'active'): SplitPlayer {
  return { id: `p${n}`, divisionId, age, sex, status };
}

describe('timeline editing model (#1112)', () => {
  it('DIV-001 AC4: in linked mode a shared edge moves the neighbour with it', () => {
    const move = linkedEdgeMove(defaults, 'm18', 'right', 40, 100)!;
    expect(move.locked).toBe(false);
    expect(move.age).toBe(40);
    expect(move.changes).toEqual([
      { id: 'm18', maxAge: 40 },
      { id: 'm36', minAge: 41 },
    ]);
  });

  it('DIV-001 AC4: the kids edge moves the men and the women together (any sex meets both)', () => {
    const move = linkedEdgeMove(defaults, 'deti', 'right', 15, 100)!;
    expect(move.changes).toEqual([
      { id: 'deti', maxAge: 15 },
      { id: 'm18', minAge: 16 },
      { id: 'zeny', minAge: 16 },
    ]);
  });

  it('DIV-001 AC4: no linked division shrinks below one year', () => {
    const move = linkedEdgeMove(defaults, 'm18', 'right', 90, 100)!;
    // Men 36–65 can give up to 64 (it keeps 65).
    expect(move.age).toBe(64);
    expect(applyRanges(defaults, move.changes).find((d) => d.id === 'm36')).toMatchObject({ minAge: 65, maxAge: 65 });
  });

  it('DIV-001 AC4: an outer edge moves alone and stays on the axis', () => {
    const move = linkedEdgeMove([division('a', 'A', 5, 40, 'any')], 'a', 'left', -3, 100)!;
    expect(move.changes).toEqual([{ id: 'a', minAge: 0 }]);
    const right = linkedEdgeMove([division('a', 'A', 5, 40, 'any')], 'a', 'right', 130, 100)!;
    expect(right.changes).toEqual([{ id: 'a', maxAge: 100 }]);
  });

  it('DIV-001 AC4: an open range keeps its end while its edge stays at the axis end', () => {
    // Ženy 18–120 on a 0–100 axis: pushing its right edge to (or past) 100 changes nothing.
    expect(linkedEdgeMove(defaults, 'zeny', 'right', 100, 100)!.changes).toEqual([]);
    expect(linkedEdgeMove(defaults, 'zeny', 'right', 101, 100)!.changes).toEqual([]);
    // Inside the axis it moves.
    expect(linkedEdgeMove(defaults, 'zeny', 'right', 90, 100)!.changes).toEqual([{ id: 'zeny', maxAge: 90 }]);
  });

  it('DIV-003 AC1: an edge shared with a started division does not move', () => {
    const started = [deti, { ...muzi18, stage: 'started' as const }, muzi36];
    expect(linkedEdgeMove(started, 'm36', 'left', 30, 100)).toEqual({ changes: [], age: 36, locked: true });
    expect(linkedEdgeMove(started, 'm18', 'right', 30, 100)!.locked).toBe(true);
  });

  it('DIV-001 AC2: a moved edge saves as PATCH requests, the shrinking division first', () => {
    const move = linkedEdgeMove(defaults, 'm18', 'right', 30, 100)!;
    expect(rangeSteps(defaults, move.changes)).toEqual([
      { kind: 'patch', id: 'm18', change: { maxAge: 30 } },
      { kind: 'patch', id: 'm36', change: { minAge: 31 } },
    ]);
  });

  it('DIV-003 AC1: seam partners are editable neighbours of the same sex (by age) or the other sex (by range)', () => {
    expect(rightAgeNeighbour(defaults, muzi18)?.id).toBe('m36');
    expect(rightAgeNeighbour(defaults, muzi66)).toBeNull();
    expect(rightAgeNeighbour(defaults, deti)).toBeNull();
    expect(rightAgeNeighbour([muzi18, { ...muzi36, stage: 'started' }], muzi18)).toBeNull();
    // Ženy 18–120 is not Muži 18–35's range: merging them would overlap Muži 36–65 (linked mode stays edge to edge).
    expect(sexPartner(defaults, muzi18)).toBeNull();
    expect(sexPartner(defaults, deti)).toBeNull();
    expect(sexPartner([division('m', 'M', 18, 35, 'male'), division('f1', 'F1', 18, 35, 'female'), division('f2', 'F2', 18, 60, 'female')], division('m', 'M', 18, 35, 'male'))?.id).toBe('f1');
  });

  it('DIV-003 AC1: "Rozdeliť vek" cuts the range in half and moves the older players with a split', () => {
    const players = [player(1, 'm36', 40, 'M'), player(2, 'm36', 55, 'M'), player(3, 'm36', 60, 'M', 'withdrawn'), player(4, 'm18', 60, 'M')];
    expect(planAgeSplit(defaults, muzi36, players, 100, 'new')).toEqual([
      { kind: 'split', id: 'new', body: { sourceDivisionId: 'm36', newName: 'Muži 51–65', minAge: 51, maxAge: 65, sexRule: 'male', playerIds: ['p2'], byAge: true } },
      { kind: 'patch', id: 'm36', change: { maxAge: 50, name: 'Muži 36–50' } },
    ]);
  });

  it('DIV-003 AC1: a split that moves nobody creates the division instead; a name without a range is kept', () => {
    expect(planAgeSplit(defaults, deti, [player(1, 'deti', 5, 'M')], 100, 'new')).toEqual([
      { kind: 'create', id: 'new', input: { name: 'Deti 9–17', minAge: 9, maxAge: 17, sexRule: 'any' } },
      { kind: 'patch', id: 'deti', change: { maxAge: 8 } },
    ]);
    // An open range is cut over the visible axis; "Muži 65+" is named after its range, so it is renamed.
    expect(planAgeSplit(defaults, muzi66, [], 100, 'new')).toEqual([
      { kind: 'create', id: 'new', input: { name: 'Muži 84+', minAge: 84, maxAge: 120, sexRule: 'male' } },
      { kind: 'patch', id: 'm66', change: { maxAge: 83, name: 'Muži 66–83' } },
    ]);
    expect(planAgeSplit(defaults, division('one', 'Jeden', 30, 30, 'any'), [], 100, 'new')).toBeNull();
    expect(planAgeSplit(defaults, { ...deti, stage: 'started' }, [], 100, 'new')).toBeNull();
  });

  it('DIV-003 AC1: "Rozdeliť M/Ž" makes the source the men\'s division and moves the women to a new one', () => {
    const players = [player(1, 'deti', 10, 'M'), player(2, 'deti', 11, 'F'), player(3, 'deti', 12, 'other')];
    expect(planSexSplit(defaults, deti, players, words, 'new')).toEqual([
      { kind: 'split', id: 'new', body: { sourceDivisionId: 'deti', newName: 'Deti · Ženy', minAge: 0, maxAge: 17, sexRule: 'female', playerIds: ['p2'], byAge: true } },
      { kind: 'patch', id: 'deti', change: { sexRule: 'male', name: 'Deti · Muži' } },
    ]);
    expect(planSexSplit(defaults, muzi18, players, words, 'new')).toBeNull();
  });

  it('DIV-003 AC1: the age seam merges the older division into the younger one over both ranges', () => {
    expect(planAgeMerge(defaults, muzi18, muzi36, words)).toEqual([
      { kind: 'merge', source: 'm36', target: 'm18' },
      { kind: 'patch', id: 'm18', change: { minAge: 18, maxAge: 65, name: 'Muži 18–65' } },
    ]);
    const a = division('a', 'Deti', 0, 9, 'any');
    const b = division('b', 'Deti 10–17', 10, 17, 'any');
    expect(planAgeMerge([a, b], a, b, words)).toEqual([
      { kind: 'merge', source: 'b', target: 'a' },
      { kind: 'patch', id: 'a', change: { minAge: 0, maxAge: 17 } },
    ]);
    expect(planAgeMerge(defaults, { ...muzi18, stage: 'started' }, muzi36, words)).toBeNull();
  });

  it('DIV-003 AC1: the M/Ž seam merges the other sex in and the division becomes one for any sex', () => {
    const m18 = division('m18', 'Muži 18–35', 18, 35, 'male');
    const z18 = division('z18', 'Ženy 18–35', 18, 35, 'female');
    expect(planSexMerge([m18, z18], m18, z18, words)).toEqual([
      { kind: 'merge', source: 'z18', target: 'm18' },
      { kind: 'patch', id: 'm18', change: { minAge: 18, maxAge: 35, sexRule: 'any', name: 'Spoločná 18–35' } },
    ]);
    const m = division('m', 'Deti · Muži', 0, 17, 'male');
    const f = division('f', 'Deti · Ženy', 0, 17, 'female');
    expect(planSexMerge([m, f], m, f, words)![1]).toEqual({ kind: 'patch', id: 'm', change: { minAge: 0, maxAge: 17, sexRule: 'any', name: 'Deti' } });
  });

  it('DIV-001 AC4: a click on a gap creates a division over the gap for its sex, with a free name', () => {
    expect(planGapDivision(defaults, { lane: 'M', start: 36, end: 39 }, words, 'new')).toEqual({
      kind: 'create',
      id: 'new',
      input: { name: 'Muži 36–39', minAge: 36, maxAge: 39, sexRule: 'male' },
    });
    expect(planGapDivision([division('x', 'Kategória 0–4', 0, 4, 'any')], { lane: 'all', start: 0, end: 4 }, words, 'new')).toMatchObject({
      input: { name: 'Kategória 0–4 2', sexRule: 'any' },
    });
  });

  it('DIV-001 AC5: "close gaps" gives a gap to the division below, or above for a gap at the bottom', () => {
    const divisions = [division('a', 'A', 3, 15, 'any'), division('m', 'M', 20, 120, 'male'), division('f', 'F', 18, 60, 'female')];
    expect(closeGaps(divisions)).toEqual([
      { id: 'a', minAge: 0 },
      { id: 'm', minAge: 16 },
      { id: 'f', minAge: 16, maxAge: 120 },
    ]);
  });

  it('DIV-001 AC5: a started division takes no gap; the other neighbour does, or the gap stays', () => {
    const divisions = [division('a', 'A', 0, 10, 'any', 'started'), division('b', 'B', 15, 120, 'any')];
    expect(closeGaps(divisions)).toEqual([{ id: 'b', minAge: 11 }]);
    expect(closeGaps([division('a', 'A', 0, 10, 'any', 'started'), division('b', 'B', 15, 120, 'any', 'started')])).toEqual([]);
  });

  it('DIV-001 AC1: made-up names stay unique and read ranges the Slovak way', () => {
    expect(rangeName(18, 35)).toBe('18–35');
    expect(rangeName(66, 120)).toBe('66+');
    expect(uniqueName('Ženy', ['ženy', 'Ženy 2'])).toBe('Ženy 3');
    expect(uniqueName('Deti', ['Ženy'])).toBe('Deti');
  });

  it('DIV-001 AC4: in free mode only the moved edge changes, so two divisions may overlap', () => {
    expect(freeEdgeMove(defaults, 'm18', 'right', 40, 100)).toEqual({ changes: [{ id: 'm18', maxAge: 40 }], age: 40, locked: false });
    expect(applyRanges(defaults, freeEdgeMove(defaults, 'm18', 'right', 40, 100)!.changes).find((d) => d.id === 'm36')).toMatchObject({ minAge: 36 });
    // At least one year; an open range keeps its end at the axis end; a started division does not move.
    expect(freeEdgeMove(defaults, 'm18', 'left', 50, 100)!.changes).toEqual([{ id: 'm18', minAge: 35 }]);
    expect(freeEdgeMove(defaults, 'zeny', 'right', 100, 100)!.changes).toEqual([]);
    expect(freeEdgeMove([{ ...muzi18, stage: 'started' }], 'm18', 'right', 40, 100)).toMatchObject({ changes: [], locked: true });
  });

  it('DIV-001 AC4: the mode picks the edge move', () => {
    expect(edgeMove('free', defaults, 'm18', 'right', 40, 100)!.changes).toHaveLength(1);
    expect(edgeMove('linked', defaults, 'm18', 'right', 40, 100)!.changes).toHaveLength(2);
  });
});
