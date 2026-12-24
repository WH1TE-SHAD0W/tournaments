import { describe, it, expect } from 'vitest';
import {
  checkDivisionForm,
  checkName,
  hasLockedGroups,
  isDivisionClosed,
  isTooSmall,
  membersByDivision,
  sortDivisions,
  splitMoveCount,
  splitPlayerIds,
  SMALL_DIVISION_MIN_PLAYERS,
  sortDivisionsByAge,
  type AdminDivision,
} from '../divisions-model';

const div = (name: string, stage: AdminDivision['stage'] = 'pool'): AdminDivision => ({ id: `id-${name}`, name, minAge: 0, maxAge: 17, sexRule: 'any', stage });

describe('DIV-003 AC1: a division is reshaped only while it is in stage pool', () => {
  it('DIV-003 AC1: pool is open; started, groups and later are closed', () => {
    expect(isDivisionClosed(div('Deti', 'pool'))).toBe(false);
    expect(isDivisionClosed(div('Deti', 'started'))).toBe(true);
    expect(isDivisionClosed(div('Deti', 'group_stage'))).toBe(true);
    expect(isDivisionClosed(div('Deti', 'playoffs'))).toBe(true);
    expect(isDivisionClosed(div('Deti', 'completed'))).toBe(true);
  });

  it('DIV-003 AC1: only group_stage and later count as locked groups; started does not', () => {
    expect(hasLockedGroups(div('Deti', 'started'))).toBe(false);
    expect(hasLockedGroups(div('Deti', 'group_stage'))).toBe(true);
    expect(hasLockedGroups(div('Deti', 'pool'))).toBe(false);
  });

  it('DIV-003 AC1: a split moves the second half of the movable players; an odd source keeps the extra one', () => {
    expect(splitPlayerIds(['a', 'b', 'c', 'd'])).toEqual(['c', 'd']);
    expect(splitPlayerIds(['a', 'b', 'c'])).toEqual(['c']);
    expect(splitPlayerIds(['a'])).toEqual([]);
    expect(splitPlayerIds([])).toEqual([]);
  });

  it('DIV-003 AC1: a name is refused when empty or when another division has it, without case or outside spaces', () => {
    expect(checkName('  ', ['Deti'], 'duplicateName')).toBe('nameRequired');
    expect(checkName(' deti ', ['Deti'], 'duplicateName')).toBe('duplicateName');
    expect(checkName('Deti', ['Ženy'], 'duplicateNewName')).toBeNull();
    expect(checkName('ŽENY', ['Ženy'], 'duplicateNewName')).toBe('duplicateNewName');
  });

  it('DIV-003 AC1: the create form refuses a blank or duplicate name, a non-integer age and a reversed range', () => {
    expect(checkDivisionForm({ name: '  ', minAge: '0', maxAge: '17', taken: [] })).toBe('nameRequired');
    expect(checkDivisionForm({ name: 'DETI', minAge: '0', maxAge: '17', taken: ['Deti'] })).toBe('duplicateName');
    expect(checkDivisionForm({ name: 'Deti', minAge: '1.5', maxAge: '17', taken: [] })).toBe('ageInvalid');
    expect(checkDivisionForm({ name: 'Deti', minAge: '0', maxAge: '121', taken: [] })).toBe('ageInvalid');
    expect(checkDivisionForm({ name: 'Deti', minAge: '18', maxAge: '17', taken: [] })).toBe('ageRange');
    expect(checkDivisionForm({ name: 'Deti', minAge: '18', maxAge: '18', taken: [] })).toBeNull();
    expect(checkDivisionForm({ name: 'Deti', minAge: '0', maxAge: '120', taken: [] })).toBeNull();
  });
});

describe('DIV-002 AC4: a division with too few active players is flagged', () => {
  it('DIV-002 AC4: the threshold is 3 active players, so 2 is flagged and 3 is not', () => {
    expect(SMALL_DIVISION_MIN_PLAYERS).toBe(3);
    expect(isTooSmall(2)).toBe(true);
    expect(isTooSmall(3)).toBe(false);
    expect(isTooSmall(0)).toBe(true);
  });
});

describe('DIV-003 AC1: counts use active players, the split may move the others', () => {
  it('DIV-003 AC1: the number is the active players; withdrawn players are in no division; pending players can still be moved', () => {
    const map = membersByDivision([
      { id: 'p1', divisionId: 'd1', status: 'active' },
      { id: 'p2', divisionId: 'd1', status: 'withdrawn' },
      { id: 'p3', divisionId: 'd1', status: 'pending' },
      { id: 'p4', divisionId: null, status: 'active' },
    ]);
    expect(map.get('d1')).toEqual({ active: 1, eligible: 1, movable: ['p1', 'p3'], everyone: 3 });
    expect(map.has('null')).toBe(false);
  });

  it('DIV-003 AC1: waitlisted and pending players are movable, and a merge moves withdrawn players too', () => {
    const map = membersByDivision([
      { id: 'p1', divisionId: 'd1', status: 'active' },
      { id: 'p2', divisionId: 'd1', status: 'active' },
      { id: 'p3', divisionId: 'd1', status: 'waitlist' },
      { id: 'p4', divisionId: 'd1', status: 'waitlist' },
      { id: 'p5', divisionId: 'd1', status: 'waitlist' },
      { id: 'p6', divisionId: 'd1', status: 'withdrawn' },
    ]);
    const entry = map.get('d1');
    expect(entry?.active).toBe(2);
    expect(entry?.movable).toHaveLength(5);
    expect(entry?.everyone).toBe(6);
  });

  it('DIV-003 AC1: a split moves the floor of half the movable players, the source keeps the extra one', () => {
    expect(splitMoveCount(5)).toBe(2);
    expect(splitMoveCount(4)).toBe(2);
    expect(splitMoveCount(3)).toBe(1);
    expect(splitMoveCount(2)).toBe(1);
    expect(splitMoveCount(1)).toBe(0);
    expect(splitPlayerIds(['a', 'b', 'c', 'd', 'e'])).toHaveLength(splitMoveCount(5));
  });
});

describe('DIV-003 AC1: divisions are listed in Slovak order', () => {
  it('DIV-003 AC1: Č sorts after C and Ch after H, and the input is not changed', () => {
    const input = [div('Čerství'), div('Ženy'), div('Chlapci'), div('Deti')];
    const sorted = sortDivisions(input).map((d) => d.name);
    expect(sorted).toEqual(['Čerství', 'Deti', 'Chlapci', 'Ženy']);
    expect(input[0].name).toBe('Čerství');
  });
});

describe('DIV-001 AC9: the cards follow the age timeline', () => {
  it('DIV-001 AC9: orders by lower age, then any before men before women, then by name (Slovak collation)', () => {
    const d = (id: string, name: string, minAge: number, sexRule: AdminDivision['sexRule']): AdminDivision => ({ id, name, minAge, maxAge: minAge + 5, sexRule, stage: 'pool' });
    const sorted = sortDivisionsByAge([d('w', 'Ženy', 0, 'female'), d('k', 'Deti', 10, 'any'), d('m', 'Muži', 0, 'male'), d('s', 'Seniori', 0, 'any')]);
    expect(sorted.map((x) => x.id)).toEqual(['s', 'm', 'w', 'k']);
  });

  it('DIV-001 AC9: equal age and sex rule fall back to Slovak name order', () => {
    const d = (id: string, name: string): AdminDivision => ({ id, name, minAge: 18, maxAge: 35, sexRule: 'male', stage: 'pool' });
    expect(sortDivisionsByAge([d('h', 'Hráči'), d('c2', 'Chlapci'), d('c', 'Čerství')]).map((x) => x.id)).toEqual(['c', 'h', 'c2']);
  });
});
