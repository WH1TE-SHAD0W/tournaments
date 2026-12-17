import { describe, it, expect } from 'vitest';
import {
  checkDivisionForm,
  isDivisionLocked,
  isTooSmall,
  membersByDivision,
  sortDivisions,
  splitPlayerIds,
  SMALL_DIVISION_MIN_PLAYERS,
  type AdminDivision,
} from '../divisions-model';

const div = (name: string, stage: AdminDivision['stage'] = 'pool'): AdminDivision => ({ id: `id-${name}`, name, minAge: 0, maxAge: 17, sexRule: 'any', stage });

describe('DIV-003 AC1: a division can be reshaped while its groups are not locked', () => {
  it('DIV-003 AC1: a pool division is open and a started or later division is closed', () => {
    expect(isDivisionLocked(div('Deti', 'pool'))).toBe(false);
    expect(isDivisionLocked(div('Deti', 'started'))).toBe(true);
    expect(isDivisionLocked(div('Deti', 'group_stage'))).toBe(true);
    expect(isDivisionLocked(div('Deti', 'playoffs'))).toBe(true);
    expect(isDivisionLocked(div('Deti', 'completed'))).toBe(true);
  });

  it('DIV-003 AC1: the split takes the second half of the members, and an odd source keeps the extra player', () => {
    expect(splitPlayerIds(['a', 'b', 'c', 'd'])).toEqual(['c', 'd']);
    expect(splitPlayerIds(['a', 'b', 'c'])).toEqual(['c']);
    expect(splitPlayerIds(['a'])).toEqual([]);
    expect(splitPlayerIds([])).toEqual([]);
  });

  it('DIV-003 AC1: the create, rename, split and merge form refuses a blank name, a non-integer age and a reversed range', () => {
    expect(checkDivisionForm({ name: '  ', minAge: '0', maxAge: '17' })).toBe('nameRequired');
    expect(checkDivisionForm({ name: 'Deti', minAge: '1.5', maxAge: '17' })).toBe('ageInvalid');
    expect(checkDivisionForm({ name: 'Deti', minAge: '0', maxAge: '121' })).toBe('ageInvalid');
    expect(checkDivisionForm({ name: 'Deti', minAge: '18', maxAge: '17' })).toBe('ageRange');
    expect(checkDivisionForm({ name: 'Deti', minAge: '18', maxAge: '18' })).toBeNull();
    expect(checkDivisionForm({ name: 'Deti', minAge: '0', maxAge: '120' })).toBeNull();
  });
});

describe('DIV-002 AC4: a division with too few players is flagged', () => {
  it('DIV-002 AC4: the threshold is 3 players, so 2 is flagged and 3 is not', () => {
    expect(SMALL_DIVISION_MIN_PLAYERS).toBe(3);
    expect(isTooSmall(2)).toBe(true);
    expect(isTooSmall(3)).toBe(false);
    expect(isTooSmall(0)).toBe(true);
  });
});

describe('DIV-003 AC1: member counts leave out withdrawn players', () => {
  it('DIV-003 AC1: withdrawn and unassigned players are not counted in any division', () => {
    const map = membersByDivision([
      { id: 'p1', divisionId: 'd1', status: 'active' },
      { id: 'p2', divisionId: 'd1', status: 'withdrawn' },
      { id: 'p3', divisionId: 'd1', status: 'pending' },
      { id: 'p4', divisionId: null, status: 'active' },
    ]);
    expect(map.get('d1')).toEqual(['p1', 'p3']);
    expect(map.has('null')).toBe(false);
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
