import type { RegistryPlayer } from '@tournaments/rules';
import { describe, expect, it } from 'vitest';
import { createFakeRegister, REGISTER_PAGE_SIZE, type RegisterQuery } from '../register.js';
import type { RegisteredPerson } from '../schema.js';
import { nextSearchStep, searchTerms, type StoredSearch } from '../search-plan.js';

// DET-002: which searches a player needs. Synthetic people; the tournament is on 29 December 2026.
const ON = '2026-12-29';
const player = (name: string, age: number | null = 36, sex: string | null = 'M'): RegistryPlayer => ({ name, age, sex, registrationYear: 2026 });

let nextNumber = 1000;
type FakePerson = RegisteredPerson & { sex: 'M' | 'F' };
const person = (name: string, birthYear = 1990, sex: 'M' | 'F' = 'M'): FakePerson => ({
  number: String((nextNumber += 1)), name, birthYear, club: null, licenceUntil: '2027-06-30', sex,
});
/** More people with this word in the name than one answer holds. */
const crowd = (word: string) => Array.from({ length: REGISTER_PAGE_SIZE + 1 }, (_, i) => person(`Hruška${i} ${word}`));

/** Follows the plan against a fake register, storing answers as the cache does; returns the queries and the last step. */
async function run(who: RegistryPlayer, people: FakePerson[], stored = new Map<string, StoredSearch>()) {
  const register = createFakeRegister(people);
  for (let i = 0; i < 12; i += 1) {
    const step = nextSearchStep(who, stored, ON);
    if (step.kind !== 'search') return { step, queries: register.queries, stored };
    const { term, menOnly } = step.query;
    const answer = await register.search(step.query);
    const known = stored.get(term);
    if (menOnly && known) stored.set(term, { ...known, menNumbers: answer.people.map((p) => p.number) });
    else stored.set(term, { word: term, foundCount: answer.foundCount, people: answer.foundCount > REGISTER_PAGE_SIZE ? [] : answer.people, menNumbers: null });
  }
  throw new Error('the plan does not end');
}
const terms = (queries: RegisterQuery[]) => queries.map((q) => (q.menOnly ? `${q.term} (men)` : q.term));
const numbers = (step: { kind: string; people?: { number: string }[] }) => step.people?.map((p) => p.number);

describe('DET-002: which words are searched', () => {
  it('DET-002 AC1: the last word goes first, without case, diacritics and additions', () => {
    expect(nextSearchStep(player('Ján VLČEK ml.'), new Map(), ON)).toEqual({ kind: 'search', query: { term: 'vlcek', menOnly: false } });
  });

  it('DET-002 AC2: a known answer is used and nothing is asked, also for another player with the same surname', async () => {
    const jan = person('Vlček Ján');
    const peter = person('Vlček Peter');
    const first = await run(player('Ján Vlček'), [jan, peter]);
    expect(terms(first.queries)).toEqual(['vlcek']);
    const second = await run(player('Peter Vlček'), [jan, peter], first.stored);
    expect(second.queries).toEqual([]);
    expect(numbers(second.step)).toEqual([jan.number, peter.number]);
  });

  it('DET-002 AC3: an answer "nobody" is used like any other, so nobody is asked twice', async () => {
    const { step, queries, stored } = await run(player('Ján Vlček'), []);
    expect(step).toEqual({ kind: 'people', people: [] });
    expect(terms(queries)).toEqual(['vlcek']);
    expect((await run(player('Ján Vlček'), [], stored)).queries).toEqual([]);
  });

  it('DET-002 AC4: "too many" moves on to the next word, so a name typed surname first is found too', async () => {
    const vlcek = person('Vlček Ján');
    const { step, queries } = await run(player('Vlček Ján'), [vlcek, ...crowd('Ján')]);
    expect(terms(queries)).toEqual(['jan', 'vlcek']);
    expect(numbers(step)).toEqual([vlcek.number]);
  });

  it('DET-002 AC4: 240 people are a complete answer, 241 are too many', async () => {
    const all = Array.from({ length: REGISTER_PAGE_SIZE }, (_, i) => person(`Vlček Ján${i}`));
    const complete = await run(player('Peter Vlček'), all);
    expect(terms(complete.queries)).toEqual(['vlcek']);
    expect(numbers(complete.step)).toHaveLength(240);
    const over = await run(player('Peter Vlček'), [...all, person('Vlček Ondrej')]);
    expect(terms(over.queries)).toEqual(['vlcek', 'peter']);
  });

  it('DET-002 AC5: for a name of two words one complete answer is enough, also without a match', async () => {
    expect(terms((await run(player('Ján Vlček'), [person('Vlček Peter')])).queries)).toEqual(['vlcek']);
  });

  it('DET-002 AC5: a longer name searches the other words only without a full match, at most three in all', async () => {
    const full = person('Kováčová Mlynárová Mária', 1996, 'F');
    const found = await run(player('Mária Kováčová Mlynárová', 30, 'F'), [full]);
    expect(terms(found.queries)).toEqual(['mlynarova']);

    const partial = person('Kováčová Mária', 1996, 'F');
    const more = await run(player('Mária Kováčová Mlynárová', 30, 'F'), [partial]);
    expect(terms(more.queries)).toEqual(['mlynarova', 'kovacova', 'maria']);
    expect(numbers(more.step)).toEqual([partial.number]); // found by two words, kept once

    const four = await run(player('Mária Zuzana Kováčová Mlynárová', 30, 'F'), []);
    expect(terms(four.queries)).toEqual(['mlynarova', 'kovacova', 'zuzana']);
  });

  it('DET-002 AC6: when every word gives too many, the full name is searched, the last word first and then as typed', async () => {
    const crowds = [...crowd('Ján'), ...crowd('Vlček')];
    const vlcek = person('Vlček Ján');
    const natural = await run(player('Ján Vlček'), [vlcek, ...crowds]);
    expect(terms(natural.queries)).toEqual(['vlcek', 'jan', 'vlcek jan']);
    expect(numbers(natural.step)).toEqual([vlcek.number]);
    const surnameFirst = await run(player('Vlček Ján'), [vlcek, ...crowds]);
    expect(terms(surnameFirst.queries)).toEqual(['jan', 'vlcek', 'jan vlcek', 'vlcek jan']);
    expect(numbers(surnameFirst.step)).toEqual([vlcek.number]);
  });

  it('DET-002 AC6: without a full match for the full name either, it is manual review and never "no match"', async () => {
    const { step, queries } = await run(player('Ján Vlček'), [person('Vlček Jančo'), ...crowd('Ján'), ...crowd('Vlček')]);
    expect(terms(queries)).toEqual(['vlcek', 'jan', 'vlcek jan', 'jan vlcek']);
    expect(step).toEqual({ kind: 'manual_review', reason: 'TOO_MANY' });
  });

  it('DET-002 AC6: a longer name with two words not searched in full is manual review, not "no match"', async () => {
    // "Kováčová Mária" could stand only in the two lists that were cut off.
    const mixed = await run(player('Mária Kováčová Mlynárová', 30, 'F'), [person('Kováčová Mária', 1996, 'F'), ...crowd('Mária'), ...crowd('Kováčová')]);
    expect(terms(mixed.queries)).toEqual(['mlynarova', 'kovacova', 'maria']);
    expect(mixed.step).toEqual({ kind: 'manual_review', reason: 'TOO_MANY' });
    // With one such word the other list of any pair is complete, so nobody is missed.
    const one = await run(player('Mária Kováčová Mlynárová', 30, 'F'), crowd('Mária'));
    expect(one.step).toEqual({ kind: 'people', people: [] });
    // Four words: three are searched and one is left. Five: two are left.
    expect((await run(player('Mária Zuzana Kováčová Mlynárová', 30, 'F'), [])).step).toEqual({ kind: 'people', people: [] });
    expect((await run(player('Mária Zuzana Jana Kováčová Mlynárová', 30, 'F'), [])).step).toEqual({ kind: 'manual_review', reason: 'TOO_MANY' });
  });

  it('DET-001 Default: a name of fewer than two words is never sent', () => {
    for (const name of ['Vlček', 'Vlček ml.', '  ', '-']) {
      expect(nextSearchStep(player(name), new Map(), ON)).toEqual({ kind: 'manual_review', reason: 'NAME_TOO_SHORT' });
    }
  });

  it('DET-009 AC6: the terms of a name are every word and both full names', () => {
    expect(searchTerms('Mária Kováčová-Mlynárová ml.')).toEqual(['maria', 'kovacova', 'mlynarova', 'mlynarova maria kovacova', 'maria kovacova mlynarova']);
    expect(searchTerms('Vlček')).toEqual(['vlcek']);
  });
});

describe('DET-004 AC5: the search for men', () => {
  it('DET-004 AC5: the same word is asked once more for men only when the first people are at the same distance', async () => {
    const man = person('Vlček Sáša', 1990, 'M');
    const woman = person('Vlček Sáša', 1990, 'F');
    const { step, queries } = await run(player('Sáša Vlček'), [man, woman]);
    expect(terms(queries)).toEqual(['vlcek', 'vlcek (men)']);
    expect(step).toMatchObject({ kind: 'people', people: [{ number: man.number, sex: 'M' }, { number: woman.number, sex: 'F' }] });

    const apart = await run(player('Ján Vlček'), [person('Vlček Ján', 1990), person('Vlček Ján', 2012)]);
    expect(terms(apart.queries)).toEqual(['vlcek']);
  });

  it("DET-004 AC5: it does not depend on the player's sex, and an answer without men ends it too", async () => {
    const women = [person('Vlček Sáša', 1990, 'F'), person('Vlček Sáša', 1989, 'F')];
    for (const sex of ['M', 'F', 'other', null]) {
      expect(terms((await run(player('Sáša Vlček', 36, sex), women)).queries)).toEqual(['vlcek', 'vlcek (men)']);
    }
  });

  it('DET-004 AC5: after a search by full name the men are asked by the full name', async () => {
    const people = [person('Vlček Ján', 1990), person('Vlček Ján', 1989), ...crowd('Ján'), ...crowd('Vlček')];
    expect(terms((await run(player('Ján Vlček'), people)).queries)).toEqual(['vlcek', 'jan', 'vlcek jan', 'vlcek jan (men)']);
  });
});
