import { describe, expect, it } from 'vitest';
import { licenceStatus, matchRegistry, registryNameWords, type RegistryPerson, type RegistryPlayer } from './registryMatch';

/** Synthetic people only; the tournament is on 29 December 2026. */
const ON = '2026-12-29';

const player = (name: string, age: number | null = 36, sex: string | null = 'M'): RegistryPlayer => ({
  name,
  age,
  sex,
  registrationYear: 2026,
});

let nextNumber = 100;
const person = (name: string, birthYear: number | null, rest: Partial<RegistryPerson> = {}): RegistryPerson => ({
  number: String((nextNumber += 1)),
  name,
  birthYear,
  sex: null,
  licenceUntil: '2027-06-30',
  ...rest,
});

const numbers = (result: ReturnType<typeof matchRegistry>) => result.matches.map((m) => m.person.number);

describe("DET-004 AC9: the examples of the spec's table", () => {
  it('DET-004 example 1: Ján Vlček, 36, against Vlček Ján 1990 is clear', () => {
    const r = matchRegistry(player('Ján Vlček'), [person('Vlček Ján', 1990)], ON);
    expect(r.clarity).toBe('clear');
    expect(r.matches[0]).toMatchObject({ nameMatch: 'full', distance: 0, licence: 'valid' });
    expect(r.likely).toBe(r.matches[0]);
  });

  it('DET-004 example 2: "vlcek jan ml." against Vlček Ján 1990 is clear', () => {
    expect(matchRegistry(player('vlcek jan ml.'), [person('Vlček Ján', 1990)], ON).clarity).toBe('clear');
  });

  it('DET-004 example 3: a birth year 22 years off is one match and unclear', () => {
    const r = matchRegistry(player('Ján Vlček'), [person('Vlček Ján', 2012)], ON);
    expect(r.matches).toHaveLength(1);
    expect(r.matches[0]?.distance).toBe(22);
    expect(r.clarity).toBe('unclear');
  });

  it('DET-004 example 4: a boy of 14 gets 2012 first and preselected, and it stays unclear', () => {
    const r = matchRegistry(player('Ján Vlček', 14), [person('Vlček Ján', 1990), person('Vlček Ján', 2012)], ON);
    expect(r.matches.map((m) => m.person.birthYear)).toEqual([2012, 1990]);
    expect(r.likely?.person.birthYear).toBe(2012);
    expect(r.clarity).toBe('unclear');
  });

  it('DET-004 example 5: 1990 and 1989 are both at distance 0, so nobody is preselected', () => {
    const r = matchRegistry(player('Ján Vlček'), [person('Vlček Ján', 1990), person('Vlček Ján', 1989)], ON);
    expect(r.matches.map((m) => m.distance)).toEqual([0, 0]);
    expect(r.likely).toBeNull();
    expect(r.clarity).toBe('unclear');
  });

  it('DET-004 example 6: Vlčeková Jana does not match Ján Vlček', () => {
    expect(matchRegistry(player('Ján Vlček'), [person('Vlčeková Jana', 1990)], ON)).toEqual({
      matches: [],
      likely: null,
      clarity: null,
      needsSex: false,
    });
  });

  it('DET-004 example 7: a double surname is one partial match and unclear', () => {
    const r = matchRegistry(player('Mária Kováčová', 30, 'F'), [person('Kováčová Mlynárová Mária', 1996)], ON);
    expect(r.matches.map((m) => m.nameMatch)).toEqual(['partial']);
    expect(r.clarity).toBe('unclear');
  });
});

describe('DET-004 AC1 and AC2: names are compared as whole words', () => {
  it('DET-004 AC1: case, diacritics, spaces, hyphens and additions do not count', () => {
    expect(registryNameWords('  KOVÁČOVÁ-Mlynárová   Mária ')).toEqual(['kovacova', 'mlynarova', 'maria']);
    for (const addition of ['ml.', 'ml', 'st.', 'St', 'jr.', 'JR', 'sr.', 'sr']) {
      expect(registryNameWords(`Ján Vlček, ${addition}`)).toEqual(['jan', 'vlcek']);
    }
    expect(registryNameWords('Pawe\u0142 Vl\u010dek')).toEqual(['pawel', 'vlcek']);
    expect(registryNameWords('Đorđe Søren')).toEqual(['dorde', 'soren']);
    expect(registryNameWords('Vlček,Ján,ml.')).toEqual(['vlcek', 'jan']);
    for (const sign of ['’', '‘', 'ʼ', '´', '`']) expect(registryNameWords(`O${sign}Vlček`)).toEqual(["o'vlcek"]);
    expect(registryNameWords('Vlc\u030cek\u00a0Ja\u0301n')).toEqual(['vlcek', 'jan']);
  });

  it('DET-004 AC2: the order of the words does not count', () => {
    const r = matchRegistry(player('Mária Kováčová Mlynárová', 30, 'F'), [person('Mlynárová-Kováčová Mária', 1996)], ON);
    expect(r.matches[0]?.nameMatch).toBe('full');
  });

  it('DET-004 AC2: a partial match counts only without a full one, in both directions', () => {
    const longer = person('Vlček Ján Peter', 1990);
    const full = person('Vlček Ján', 1960);
    expect(numbers(matchRegistry(player('Ján Vlček'), [longer, full], ON))).toEqual([full.number]);
    expect(matchRegistry(player('Ján Vlček'), [longer], ON).matches[0]?.nameMatch).toBe('partial');
    expect(matchRegistry(player('Ján Peter Vlček'), [full], ON).matches[0]?.nameMatch).toBe('partial');
  });

  it('DET-004 AC2: one shared word, a part of a word or a name of one word never matches', () => {
    const people = [person('Vlček Peter', 1990), person('Vlčekov Ján', 1990), person('Ján', 1990)];
    expect(matchRegistry(player('Ján Vlček'), people, ON).matches).toEqual([]);
    expect(matchRegistry(player('Vlček ml.'), [person('Vlček', 1990), person('Vlček Ján', 1990)], ON).matches).toEqual([]);
  });

  it('DET-004 AC2: a repeated word has to be repeated on the other side too', () => {
    expect(matchRegistry(player('Ján Ján'), [person('Vlček Ján', 1990)], ON).matches).toEqual([]);
  });
});

describe('DET-004 AC3 to AC5: the birth year and the sex only order', () => {
  it('DET-004 AC3: the only match stays, however far off its age and sex are', () => {
    const r = matchRegistry(player('Ján Vlček', 9, 'F'), [person('Vlček Ján', 1940, { sex: 'M' })], ON);
    expect(r.matches).toHaveLength(1);
    expect(r.matches[0]?.sexFits).toBe(false);
    expect(r.likely).toBe(r.matches[0]);
  });

  it('DET-004 AC4: the smaller distance is first and a person without a birth year last', () => {
    const none = person('Vlček Ján', null);
    const far = person('Vlček Ján', 1980);
    const near = person('Vlček Ján', 1991);
    const r = matchRegistry(player('Ján Vlček'), [none, far, near], ON);
    expect(numbers(r)).toEqual([near.number, far.number, none.number]);
    expect(r.matches.map((m) => m.distance)).toEqual([1, 9, null]);
    expect(r.likely?.person).toBe(near);
  });

  it('DET-004 AC4: for a player without an age every distance is unknown and nobody is ahead by it', () => {
    const r = matchRegistry(player('Ján Vlček', null), [person('Vlček Ján', 1990), person('Vlček Ján', 2012)], ON);
    expect(r.matches.map((m) => m.distance)).toEqual([null, null]);
    expect(r.likely).toBeNull();
    expect(r.needsSex).toBe(true);
  });

  it("DET-004 AC5: at the same distance the player's own sex is first and preselected", () => {
    const man = person('Vlček Sáša', 1990, { sex: 'M' });
    const woman = person('Vlček Sáša', 1989, { sex: 'F' });
    const r = matchRegistry(player('Sáša Vlček', 36, 'F'), [man, woman], ON);
    expect(numbers(r)).toEqual([woman.number, man.number]);
    expect(r.likely?.person).toBe(woman);
    expect(r.needsSex).toBe(false);
  });

  it('DET-004 AC5: a sex that is not known comes between the two and preselects nobody', () => {
    const woman = person('Vlček Ján', 1990, { sex: 'F' });
    const unknown = person('Vlček Ján', 1990);
    const man = person('Vlček Ján', 1990, { sex: 'M' });
    for (const people of [[woman, unknown, man], [man, unknown]]) {
      const r = matchRegistry(player('Ján Vlček'), people, ON);
      expect(numbers(r)).toEqual([man, unknown, woman].filter((p) => people.includes(p)).map((p) => p.number));
      expect(r.likely).toBeNull();
      expect(r.needsSex).toBe(true);
    }
  });

  it('DET-004 AC4: a birth year that is not a number counts as missing', () => {
    const near = person('Vlček Ján', 1990);
    const r = matchRegistry(player('Ján Vlček'), [person('Vlček Ján', Number.NaN), near, person('Vlček Ján', Number.NaN)], ON);
    expect(r.likely?.person).toBe(near);
    expect(r.matches.map((m) => m.distance)).toEqual([0, null, null]);
  });

  it('DET-004 AC5: the sex never beats the distance', () => {
    const woman = person('Vlček Sáša', 1990, { sex: 'F' });
    const man = person('Vlček Sáša', 1992, { sex: 'M' });
    expect(matchRegistry(player('Sáša Vlček'), [man, woman], ON).likely?.person).toBe(woman);
  });

  it('DET-004 AC5: the search for men is needed only when the first people are at the same distance, for every sex alike', () => {
    const tie = [person('Vlček Ján', 1990), person('Vlček Ján', 1989)];
    for (const sex of ['M', 'F', 'other', null]) {
      expect(matchRegistry(player('Ján Vlček', 36, sex), tie, ON).needsSex).toBe(true);
    }
    const tieBehind = [person('Vlček Ján', 1990), person('Vlček Ján', 1950), person('Vlček Ján', 1950)];
    expect(matchRegistry(player('Ján Vlček'), tieBehind, ON).needsSex).toBe(false);
  });

  it('DET-004 AC5: a sex known from an earlier search does not reorder people behind the first', () => {
    const first = person('Vlček Ján', 1990);
    const woman = person('Vlček Ján', 1950, { sex: 'F' });
    const man = person('Vlček Ján', 1950, { sex: 'M' });
    expect(numbers(matchRegistry(player('Ján Vlček'), [man, woman, first], ON))).toEqual([first.number, woman.number, man.number]);
  });

  it('DET-004 AC5: sex `other` or none is not compared; a valid licence and then the lower number decide', () => {
    const expired = person('Vlček Ján', 1990, { number: '8', sex: 'M', licenceUntil: '2025-06-30' });
    const higher = person('Vlček Ján', 1990, { number: '1000', sex: 'M' });
    const lower = person('Vlček Ján', 1990, { number: '999', sex: 'F' });
    for (const sex of ['other', null]) {
      const r = matchRegistry(player('Ján Vlček', 36, sex), [expired, higher, lower], ON);
      expect(numbers(r)).toEqual(['999', '1000', '8']);
      expect(r.matches.every((m) => m.sexFits === null)).toBe(true);
      expect(r.likely).toBeNull();
    }
  });

  it("DET-004 AC9: the order does not depend on the answer's order and the answer is not changed", () => {
    const people = [person('Vlček Ján', 2012), person('Vlček Ján', null), person('Vlček Ján', 1990)];
    const before = [...people];
    const forward = numbers(matchRegistry(player('Ján Vlček'), people, ON));
    expect(people).toEqual(before);
    expect(numbers(matchRegistry(player('Ján Vlček'), [...people].reverse(), ON))).toEqual(forward);
  });
});

describe('DET-004 AC6: a licence on the tournament date', () => {
  it('DET-004 AC6: it is valid on its last day, expired the day after and unknown without a readable date', () => {
    expect(licenceStatus('2026-12-29', ON)).toBe('valid');
    expect(licenceStatus('2027-01-01', ON)).toBe('valid');
    expect(licenceStatus('2028-02-29', ON)).toBe('valid');
    expect(licenceStatus('2026-12-28', ON)).toBe('expired');
    for (const unreadable of [null, '', '30.6.2027', '2027-02-30', '2027-13-01', '2027-00-10', '2027-02-29', '2027-06-00', 'neuvedené']) {
      expect(licenceStatus(unreadable, ON)).toBe('unknown');
    }
  });

  it('DET-004 AC6: an unreadable date leaves the rest of the people as they are', () => {
    const people = [person('Vlček Ján', 1990, { licenceUntil: 'x' }), person('Vlček Ján', 1950)];
    expect(matchRegistry(player('Ján Vlček'), people, ON).matches.map((m) => m.licence)).toEqual(['unknown', 'valid']);
  });
});

describe('DET-004 AC7 and AC8: the likely person and a clear detection', () => {
  it('DET-004 AC7: a valid licence or a lower number alone preselects nobody', () => {
    const people = [person('Vlček Ján', 1990, { sex: 'M' }), person('Vlček Ján', 1990, { sex: 'M', licenceUntil: '2020-06-30' })];
    const r = matchRegistry(player('Ján Vlček'), people, ON);
    expect(r.matches[0]?.licence).toBe('valid');
    expect(r.likely).toBeNull();
  });

  it('DET-004 AC8: a distance of 1 year is still clear, 2 years are not', () => {
    expect(matchRegistry(player('Ján Vlček'), [person('Vlček Ján', 1991)], ON).clarity).toBe('clear');
    expect(matchRegistry(player('Ján Vlček'), [person('Vlček Ján', 1988)], ON).clarity).toBe('clear');
    expect(matchRegistry(player('Ján Vlček'), [person('Vlček Ján', 1992)], ON).clarity).toBe('unclear');
    expect(matchRegistry(player('Ján Vlček'), [person('Vlček Ján', null)], ON).clarity).toBe('unclear');
  });

  it('DET-004 AC8: an expired or unknown licence, or a second full match with any licence, is unclear', () => {
    expect(matchRegistry(player('Ján Vlček'), [person('Vlček Ján', 1990, { licenceUntil: '2025-06-30' })], ON).clarity).toBe('unclear');
    expect(matchRegistry(player('Ján Vlček'), [person('Vlček Ján', 1990, { licenceUntil: null })], ON).clarity).toBe('unclear');
    const second = person('Vlček Ján', 1950, { licenceUntil: '2015-06-30' });
    expect(matchRegistry(player('Ján Vlček'), [person('Vlček Ján', 1990), second], ON).clarity).toBe('unclear');
  });

  it('DET-004 AC8: a partial match beside the only full one does not make it unclear', () => {
    const people = [person('Vlček Ján', 1990), person('Vlček Ján Peter', 1990)];
    expect(matchRegistry(player('Ján Vlček'), people, ON).clarity).toBe('clear');
  });
});
