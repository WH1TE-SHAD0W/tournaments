import { describe, expect, it } from 'vitest';
import type { DetectedPerson } from '../schema.js';
import { detectionView, type DetectionPlayerRow } from '../view.js';

// DET-006, DET-007: what is worked out on read. Synthetic people; the tournament is on 29 December 2026.
const options = { date: '2026-12-29', realRegister: true };
const player = (rest: Partial<DetectionPlayerRow> = {}): DetectionPlayerRow => ({
  id: 'p1', name: 'Ján Vlček', age: 36, sex: 'M', status: 'active', memberState: 'off', clubPlayer: false, createdAt: new Date('2026-12-20T10:00:00Z'), ...rest,
});
const person = (number: string, rest: Partial<DetectedPerson> = {}): DetectedPerson => ({
  number, name: 'Vlček Ján', birthYear: 1990, club: 'STK Vzorový', licenceUntil: '2027-06-30', sex: null, ...rest,
});
type Stored = NonNullable<Parameters<typeof detectionView>[1]>;
const stored = (rest: Partial<Stored>): Stored => ({
  state: 'found', reason: null, people: [], foundCount: rest.people?.length ?? 0, decision: null, decidedNumbers: [], decidedAt: null, checkedAt: null,
  licenceUntil: null, licenceActive: null, licenceOverride: null, autoCheck: true, ...rest,
});
const active = { licenceUntil: '2027-06-30', licenceActive: true };
const expired = { licenceUntil: '2025-06-30', licenceActive: false };
const view = (rest: Partial<Stored> | null, who = player()) => detectionView(who, rest === null ? null : stored(rest), options);

describe('DET-007: the flag and the column "Overenie SSTZ"', () => {
  it('DET-007 AC7: every value of the table', () => {
    const one = [person('1')];
    const old = [person('1', { licenceUntil: '2025-06-30' })];
    const unknown = [person('1', { licenceUntil: null })];
    const cases: Array<[string, Partial<Stored> | null, string, string | null]> = [
      ['never queued', null, 'unchecked', null],
      ['a row without a check', { state: 'unchecked' }, 'unchecked', null],
      ['in the queue', { state: 'waiting' }, 'waiting', null],
      ['manual review', { state: 'manual_review', reason: 'TOO_MANY' }, 'manual_review', null],
      ['no match', { state: 'none' }, 'not_found', null],
      ['found with an active licence', { people: one, ...active }, 'found', 'clear'],
      ['found, not active', { people: old, ...expired }, 'licence_inactive', null],
      ['found, unknown', { people: unknown }, 'licence_unknown', null],
      ['rejected', { people: one, ...active, decision: 'rejected', decidedNumbers: ['1'] }, 'rejected', null],
    ];
    for (const [name, detection, verification, flag] of cases) expect(view(detection), name).toMatchObject({ verification, flag });
    expect(view({ people: one, ...active, decision: 'confirmed', decidedNumbers: ['1'] }, player({ memberState: 'sstz' }))).toMatchObject({ verification: 'verified', flag: null });
  });

  it('DET-007 AC1: "SSTZ" for a clear detection, "SSTZ?" for several people, a partial match or another birth year', () => {
    expect(view({ people: [person('1')], ...active }).flag).toBe('clear');
    expect(view({ people: [person('1'), person('2', { licenceUntil: '2020-06-30' })] }).flag).toBe('unclear');
    expect(view({ people: [person('1', { name: 'Vlček Ján Peter' })], ...active }).flag).toBe('unclear');
    expect(view({ people: [person('1', { birthYear: 2012 })], ...active }).flag).toBe('unclear');
  });

  it('DET-007 AC3, AC6: no red flag for "Klub", "SSTZ", a decision or without an active licence', () => {
    const found = { people: [person('1')], ...active };
    for (const memberState of ['club', 'sstz'] as const) expect(view(found, player({ memberState, clubPlayer: memberState === 'club' })).flag).toBeNull();
    for (const decision of ['confirmed', 'rejected'] as const) expect(view({ ...found, decision, decidedNumbers: ['1'] }).flag).toBeNull();
    expect(view({ people: [person('1', { licenceUntil: null })] }).flag).toBeNull();
  });

  it('DET-007 AC3: an earlier finding keeps its flag while a new check waits or after one that failed', () => {
    for (const state of ['waiting', 'manual_review'] as const) expect(view({ state, people: [person('1')], ...active }).flag).toBe('clear');
  });

  it('DET-011 AC2: a licence set by hand wins for the flag and the column', () => {
    expect(view({ people: [person('1')], ...active, licenceOverride: false })).toMatchObject({ flag: null, verification: 'licence_inactive' });
    expect(view({ people: [person('1', { licenceUntil: '2025-06-30' })], ...expired, licenceOverride: true })).toMatchObject({ flag: 'unclear', verification: 'found' });
    expect(view({ state: 'none', licenceOverride: true })).toMatchObject({ flag: null, verification: 'not_found' }); // nobody was found
  });
});

describe('DET-006: the section', () => {
  it('DET-006 AC2: the five groups; a player who was not checked stands with the waiting ones', () => {
    const groups = [null, { state: 'waiting' as const }, { people: [person('1')] }, { state: 'manual_review' as const }, { state: 'none' as const }, { decision: 'confirmed' as const }, { decision: 'rejected' as const }].map((d) => view(d).group);
    expect(groups).toEqual(['waiting', 'waiting', 'to_check', 'to_check', 'none', 'confirmed', 'rejected']);
  });

  it('DET-006 AC3, AC5: people in the order of the matching with the likely one, notes and a link', () => {
    const young = player({ age: 14 });
    const { people } = view({ people: [person('1', { sex: 'F' }), person('2', { birthYear: 2012, name: 'VLČEK JÁN', licenceUntil: '2020-06-30' })] }, young);
    expect(people.map((p) => [p.number, p.likely, p.licence, p.notes, p.registerUrl])).toEqual([
      ['2', true, 'inactive', [], 'https://www.sstz.sk/hraci/2'],
      ['1', false, 'active', ['BIRTH_YEAR', 'SEX'], 'https://www.sstz.sk/hraci/1'],
    ]);
    expect(view({ people: [person('3', { name: 'Vlček Ján Peter' })] }).people[0]!.notes).toEqual(['PARTIAL_NAME']);
    expect(detectionView(player(), stored({ people: [person('1')] }), { ...options, realRegister: false }).people[0]!.registerUrl).toBeNull();
    expect(view({ people: [person('1/../../x')] }).people[0]!.registerUrl).toBeNull();
  });

  it('DET-006 AC4: the licence of the only, likely or confirmed person; several, or nobody', () => {
    const two = [person('1'), person('2', { birthYear: 1989, licenceUntil: '2025-06-30' })];
    const cases: Array<[Partial<Stored> | null, unknown]> = [
      [{ people: [person('1')], ...active }, { status: 'active', until: '2027-06-30', byHand: false }],
      [{ people: [person('1')], ...expired }, { status: 'inactive', until: '2025-06-30', byHand: false }],
      [{ people: [person('1', { licenceUntil: null })] }, { status: 'unknown', until: null, byHand: false }],
      [{ people: two }, { status: 'several', until: null, byHand: false }],
      [{ people: two, decision: 'confirmed', decidedNumbers: ['2'], ...expired }, { status: 'inactive', until: '2025-06-30', byHand: false }],
      [{ people: two, decision: 'rejected', decidedNumbers: ['1', '2'] }, { status: 'none', until: null, byHand: false }],
      [{ state: 'none' }, { status: 'none', until: null, byHand: false }],
      [null, { status: 'none', until: null, byHand: false }],
      [{ people: [], decision: 'confirmed' }, { status: 'unknown', until: null, byHand: false }], // confirmed by hand without a number
      // DET-011 item 2: by hand, with the register's date only where it says the same.
      [{ people: [person('1')], ...active, licenceOverride: true }, { status: 'active', until: '2027-06-30', byHand: true }],
      [{ people: [person('1')], ...active, licenceOverride: false }, { status: 'inactive', until: null, byHand: true }],
      [{ state: 'none', licenceOverride: true }, { status: 'active', until: null, byHand: true }],
    ];
    for (const [detection, licence] of cases) expect(view(detection).licence).toEqual(licence);
  });

  it('DET-006 AC4, DET-011 AC3: a person confirmed by another number, or without one, never gets the licence of somebody else', () => {
    const one = [person('1')];
    for (const decidedNumbers of [['9'], []]) {
      expect(view({ people: one, decision: 'confirmed', decidedNumbers })).toMatchObject({ licence: { status: 'unknown', until: null }, verification: 'licence_unknown', flag: null });
      expect(view({ people: one, decision: 'confirmed', decidedNumbers, licenceOverride: true })).toMatchObject({ licence: { status: 'active', byHand: true }, verification: 'found' });
    }
    expect(view({ people: [person('1'), person('2')], decision: 'confirmed', decidedNumbers: ['1'], ...active })).toMatchObject({ licence: { status: 'active' }, verification: 'found' });
  });

  it('DET-006 AC6: the reason is given with manual review only', () => {
    expect(view({ state: 'manual_review', reason: 'TIMEOUT' }).reason).toBe('TIMEOUT');
    expect(view({ state: 'waiting', reason: 'TIMEOUT' }).reason).toBeNull();
  });
});
