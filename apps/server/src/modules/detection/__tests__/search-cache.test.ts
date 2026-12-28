import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { removeExpiredRows } from '../../../lib/expired-rows.js';
import type { Db } from '../../../lib/db.js';
import { createLogger } from '../../../lib/logger.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createFakeRegister, FAKE_PEOPLE, REGISTER_PAGE_SIZE, RegisterError, type PlayerRegister, type RegisterQuery } from '../register.js';
import { registrySearches } from '../schema.js';
import { searchTerms } from '../search-plan.js';
import { askRegister, forgetSearches, readSearches, storeAnswer } from '../search-cache.js';

const NOW = new Date('2026-12-28T10:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const at = (days: number, ms = 0) => new Date(NOW.getTime() + days * DAY + ms);
const lines: Record<string, unknown>[] = [];
const logger = createLogger((line) => lines.push(JSON.parse(line) as Record<string, unknown>));
const options = { now: NOW, cacheDays: 7 };
/** One search as the worker makes it: asked first, stored only when the answer is good. */
const searchAndStore = async (db: Db, register: PlayerRegister, query: RegisterQuery, at: { now: Date; cacheDays: number }) =>
  storeAnswer(db, query, await askRegister(register, query, logger), at);
const word = (term: string) => ({ term, menOnly: false });
const men = (term: string) => ({ term, menOnly: true });

describe('the cache of the register searches', () => {
  let t: Awaited<ReturnType<typeof createTestDatabase>>;
  beforeEach(async () => {
    lines.length = 0;
    t = await createTestDatabase();
  });
  afterEach(() => t.cleanup());

  const rows = () => t.db.select().from(registrySearches).orderBy(registrySearches.word);
  const words = async () => (await rows()).map((r) => r.word);

  it('DET-002 AC2, DET-010 AC1: an answer is stored once per word and read for everybody with that word', async () => {
    const register = createFakeRegister();
    await searchAndStore(t.db, register, word('vlcek'), options);
    for (const name of ['Ján Vlček', 'Vlček Peter', 'vlcek jan ml.']) {
      expect([...(await readSearches(t.db, name, NOW)).keys()]).toEqual(['vlcek']);
    }
    expect(await readSearches(t.db, 'Jozef Hruška', NOW)).toEqual(new Map());
    const [row] = await rows();
    expect(row).toMatchObject({ foundCount: 3, menNumbers: null, fetchedAt: NOW, expiresAt: at(7) });
  });

  it('DET-009 AC3: only number, name, birth year, club and licence date of a person are kept', async () => {
    const kept = { number: '900005', name: 'Hruška Jozef', birthYear: 1985, club: 'ŠKST Horná', licenceUntil: '2024-06-30' };
    const talkative: PlayerRegister = { search: async () => ({ foundCount: 1, listedCount: 1, people: [{ ...kept, sex: 'M', email: 'jozef@example.test' } as typeof kept] }) };
    await searchAndStore(t.db, talkative, word('hruska'), options);
    expect((await rows())[0]!.people).toEqual([kept]);
  });

  it('DET-002 AC3: an entry is valid for the configured days, "nobody" included, and is replaced by a new search', async () => {
    await searchAndStore(t.db, createFakeRegister([]), word('vlcek'), options);
    expect((await readSearches(t.db, 'Ján Vlček', at(7, -1))).get('vlcek')).toMatchObject({ foundCount: 0, people: [] });
    expect((await readSearches(t.db, 'Ján Vlček', at(7))).size).toBe(0);
    await searchAndStore(t.db, createFakeRegister(), word('vlcek'), { now: at(7), cacheDays: 2 });
    expect(await rows()).toMatchObject([{ word: 'vlcek', foundCount: 3, fetchedAt: at(7), expiresAt: at(9) }]);
  });

  it('DET-002 AC4: "too many" keeps the number and none of the people', async () => {
    const many = Array.from({ length: REGISTER_PAGE_SIZE + 1 }, (_, i) => ({ ...FAKE_PEOPLE[0]!, number: String(i) }));
    await searchAndStore(t.db, createFakeRegister(many), word('jan'), options);
    expect(await rows()).toMatchObject([{ word: 'jan', foundCount: 241, people: [] }]);
  });

  it('DET-002 AC3: a failed search is not kept and leaves the earlier answer', async () => {
    await searchAndStore(t.db, createFakeRegister(), word('vlcek'), options);
    const before = await rows();
    const down = createFakeRegister([], () => {
      throw new RegisterError('UNAVAILABLE');
    });
    await expect(searchAndStore(t.db, down, word('vlcek'), options)).rejects.toMatchObject({ reason: 'UNAVAILABLE' });
    await expect(searchAndStore(t.db, down, word('hruska'), options)).rejects.toMatchObject({ reason: 'UNAVAILABLE' });
    expect(await rows()).toEqual(before);
  });

  it('DET-005 AC2: a list shorter than the number the register gives is FORMAT_CHANGED, never "nobody"', async () => {
    const person = { number: '1', name: 'Vlček Ján', birthYear: 1990, club: null, licenceUntil: null };
    const answers: Awaited<ReturnType<PlayerRegister['search']>>[] = [
      { foundCount: 3, listedCount: 0, people: [] },
      { foundCount: 3, listedCount: 1, people: [person] },
      { foundCount: 0, listedCount: 1, people: [person] },
    ];
    for (const answer of answers) {
      await expect(searchAndStore(t.db, { search: async () => answer }, word('vlcek'), options)).rejects.toMatchObject({ reason: 'FORMAT_CHANGED' });
    }
    expect(await rows()).toEqual([]);
    // DET-003 AC8: one line each, without the word or the answer.
    expect(lines).toHaveLength(answers.length);
    expect(lines[0]).toEqual({ msg: 'register request failed', reason: 'FORMAT_CHANGED', status: null, size: null, level: 'warn', ts: expect.any(String) as string });
  });

  it('DET-002 AC4: a person listed twice is a complete answer and is kept once', async () => {
    const person = { number: '1', name: 'Vlček Ján', birthYear: 1990, club: null, licenceUntil: null };
    await searchAndStore(t.db, { search: async () => ({ foundCount: 2, listedCount: 2, people: [person] }) }, word('vlcek'), options);
    expect(await rows()).toMatchObject([{ foundCount: 2, people: [person] }]);
  });

  it('DET-004 AC5: the numbers of the men are added to the answer and do not make it valid for longer', async () => {
    const register = createFakeRegister();
    await searchAndStore(t.db, register, word('vlcek'), options);
    await searchAndStore(t.db, register, men('vlcek'), { now: at(3), cacheDays: 7 });
    expect(await rows()).toMatchObject([{ foundCount: 3, menNumbers: ['900001', '900002'], fetchedAt: NOW, expiresAt: at(7) }]);
    // A new search of the word starts without them: the people may have changed.
    await searchAndStore(t.db, register, word('vlcek'), { now: at(3), cacheDays: 7 });
    expect(await rows()).toMatchObject([{ menNumbers: null }]);
  });

  it('DET-009 AC4: the 10-minute timer removes an entry once it is no longer valid', async () => {
    await searchAndStore(t.db, createFakeRegister(), word('vlcek'), { now: at(-7), cacheDays: 7 });
    await searchAndStore(t.db, createFakeRegister(), word('hruska'), options);
    await removeExpiredRows(t.db, NOW);
    expect(await words()).toEqual(['hruska']);
  });

  it('DET-009 AC6: forgetting a name removes its words and full names and nobody else', async () => {
    for (const term of ['vlcek', 'jan', 'vlcek jan', 'jan vlcek', 'hruska']) await searchAndStore(t.db, createFakeRegister([]), word(term), options);
    await forgetSearches(t.db, searchTerms('Ján Vlček ml.'));
    expect(await words()).toEqual(['hruska']);
  });
});
