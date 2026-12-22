import { describe, expect, it } from 'vitest';
import { foldNicknameWords, nicknameKey, nicknameProblem, normaliseNickname, oddNicknameReason } from './nickname';
import { EXCLUDED_FOLDED, WORDS_CS, WORDS_EN, WORDS_SK } from './nicknameWordList';

/**
 * Listed words are read from the vendored lists, never spelled out here (REG-008 item 15). A plain entry: one word of
 * letters a-z only, 5 or more of them, not excluded.
 */
const ENTRIES = [...WORDS_CS, ...WORDS_EN, ...WORDS_SK];
const EXCLUDED = new Set(EXCLUDED_FOLDED);
const plain = (list: readonly string[]) => list.find((entry) => /^[a-z]{5,}$/.test(entry) && !EXCLUDED.has(entry))!;
const WORD = plain(WORDS_CS);
const PHRASE = WORDS_EN.find((entry) => /^[a-z]{3,} [a-z]{3,}$/.test(entry) && !EXCLUDED.has(entry))!;
const SHORT = ENTRIES.find((entry) => /^[a-z]{2}$/.test(entry))!;
/** Accents every vowel, as a Slovak keyboard might. */
const accented = (word: string) => word.replace(/[aeiouy]/g, (vowel) => ({ a: 'á', e: 'é', i: 'í', o: 'ó', u: 'ú', y: 'ý' })[vowel]!);

/** REG-008: nickname checks. Synthetic nicknames only. */
describe('REG-008: a nickname is stored in one form', () => {
  it('REG-008 AC10: is trimmed and runs of spaces inside collapse to one', () => {
    expect(normaliseNickname('  Malý \t  Kubo ')).toBe('Malý Kubo');
  });

  it('REG-008 AC10: a decomposed accent is composed and invisible characters are dropped', () => {
    expect(normaliseNickname('Pet\u030Co')).toBe('Peťo');
    expect(normaliseNickname('Ku\u200Bbo\u0000')).toBe('Kubo');
    expect(normaliseNickname('Malý \u200B Kubo')).toBe('Malý Kubo');
    expect(normaliseNickname('Pet\u200B\u030Co')).toBe('Peťo');
  });

  it.each(['\u3164', '\u115F', '\u2800', '\u034F', '\uFE0F', '\uFEFF', '\uD800'])('REG-008 AC10: the invisible character %j is dropped', (blank) => {
    expect(normaliseNickname(`Ku${blank}bo${blank}`)).toBe('Kubo');
    expect(nicknameProblem(`${WORD.slice(0, 2)}${blank}${WORD.slice(2)}`)).toBe('offensive');
    expect(nicknameProblem(blank.repeat(3))).toBe('too_short');
  });

  it.each(['  Malý \t Kubo ', 'Pet\u200B\u030Co', ' \u0000 Ku\u0000 \u200B bo'])('REG-008 AC10: normalising %j twice changes nothing', (raw) => {
    const once = normaliseNickname(raw);
    expect(normaliseNickname(once)).toBe(once);
  });
});

describe('REG-008: nicknames that count as the same name', () => {
  it.each(['kubo', 'Kubo ', 'KUBO', 'Kúbo', 'K\u200Bubo'])('REG-008 AC2: %j is the nickname "Kubo"', (name) => {
    expect(nicknameKey(name)).toBe(nicknameKey('Kubo'));
  });

  it('REG-008 AC2: "jakub kovac" is the name "Jakub  Kováč"; another name is not', () => {
    expect(nicknameKey('jakub kovac')).toBe(nicknameKey('Jakub  Kováč'));
    expect(nicknameKey('Jakub Kováčik')).not.toBe(nicknameKey('Jakub Kováč'));
  });
});

describe('REG-008: refused nicknames', () => {
  it('REG-008 AC2: 2 to 30 characters after trimming, an accented letter being one', () => {
    expect(nicknameProblem('')).toBe('too_short');
    expect(nicknameProblem('  K  ')).toBe('too_short');
    expect(nicknameProblem('\u200B\u200B\u200B')).toBe('too_short');
    expect(nicknameProblem('\u0301\u0301')).toBe('too_short');
    expect(nicknameProblem('Ku')).toBeNull();
    expect(nicknameProblem('😀'.repeat(30))).toBeNull();
    expect(nicknameProblem('😀'.repeat(31))).toBe('too_long');
    expect(nicknameProblem('žo'.repeat(15))).toBeNull();
    expect(nicknameProblem(` ${'z\u030Co'.repeat(15)} `)).toBeNull();
    expect(nicknameProblem(`${'žo'.repeat(15)}a`)).toBe('too_long');
  });
});

describe('REG-008: the prohibited-word list', () => {
  it.each([
    ['as listed', (w: string) => w],
    ['in capitals', (w: string) => w.toUpperCase()],
    ['with diacritics', accented],
    ['as one word of a longer nickname', (w: string) => `Veľký ${w}-7`],
    ['in full-width letters', (w: string) => [...w].map((c) => String.fromCodePoint(c.codePointAt(0)! + 0xfee0)).join('')],
    ['with its letters spaced out', (w: string) => [...w].join(' ')],
    ['with digits for o, e, a, s and t', (w: string) => w.replace(/o/g, '0').replace(/e/g, '3').replace(/a/g, '4').replace(/s/g, '5').replace(/t/g, '7')],
  ])('REG-008 AC15: a listed word %s is refused', (_how, write) => {
    expect(nicknameProblem(write(WORD))).toBe('offensive');
    expect(nicknameProblem(write(plain(WORDS_EN)))).toBe('offensive');
    expect(nicknameProblem(write(plain(WORDS_SK)))).toBe('offensive');
  });

  it('REG-008 AC15: the digit 1 is read once as i and once as l', () => {
    const withI = ENTRIES.find((e) => /^[a-z]{4,}$/.test(e) && e.includes('i') && !e.includes('l') && !EXCLUDED.has(e))!;
    const withL = ENTRIES.find((e) => /^[a-z]{4,}$/.test(e) && e.includes('l') && !e.includes('i') && !EXCLUDED.has(e))!;
    expect(nicknameProblem(withI.replaceAll('i', '1'))).toBe('offensive');
    expect(nicknameProblem(withL.replaceAll('l', '1'))).toBe('offensive');
    expect(foldNicknameWords('Kubo 15')).toEqual(['kubo is', 'kubo ls']);
  });

  it('REG-008 AC15: an entry of several words is refused as consecutive whole words, or written as one', () => {
    const [first, second] = PHRASE.split(' ') as [string, string];
    expect(nicknameProblem(`Kubo ${first} ${second}`)).toBe('offensive');
    expect(nicknameProblem(`${first}_${second}`)).toBe('offensive');
    expect(nicknameProblem(`${first}${second}`)).toBe('offensive');
    expect(nicknameProblem(`${first} Kubo ${second}`)).toBeNull();
  });

  it('REG-008 AC15: a word that merely contains an entry passes', () => {
    expect(nicknameProblem(`${WORD}ovič`)).toBeNull();
    expect(nicknameProblem(`Kubo${WORD}`)).toBeNull();
    expect(nicknameProblem('Kubo 15')).toBeNull();
  });

  it('REG-008 AC15: an entry under 3 letters is refused only as the whole nickname', () => {
    expect(nicknameProblem(SHORT)).toBe('offensive');
    expect(nicknameProblem([...SHORT].join('.'))).toBe('offensive');
    expect(nicknameProblem(`Kubo ${SHORT}`)).toBeNull();
  });

  it('REG-008 AC15: every entry that is not excluded and folds to letters is refused', () => {
    const missed = ENTRIES.filter((entry) => {
      const foldings = foldNicknameWords(entry).filter((folded) => folded !== '' && !EXCLUDED.has(folded));
      return foldings.length > 0 && [...entry].length <= 30 && [...entry].length >= 2 && nicknameProblem(entry) !== 'offensive';
    });
    expect(missed).toEqual([]);
  });

  it('REG-008 AC15: an entry that folds to no letters is skipped', () => {
    const empty = ENTRIES.filter((entry) => foldNicknameWords(entry).every((folded) => folded === ''));
    expect(empty.length).toBeGreaterThan(0);
    expect(nicknameProblem('?!')).toBeNull();
  });

  it('REG-008 AC15: each exclusion is a folded entry and the excluded words pass', () => {
    const folded = new Set(ENTRIES.flatMap(foldNicknameWords));
    expect(EXCLUDED_FOLDED.filter((entry) => !folded.has(entry))).toEqual([]);
    expect(EXCLUDED_FOLDED.filter((entry) => nicknameProblem(entry) !== null)).toEqual([]);
  });

  it.each(['Horný', 'Kohút', 'Sýkorka', 'Koberec', 'Odvaha', 'Hore', 'Peklo', 'Spať'])('REG-008 AC15: the ordinary word %j passes', (nickname) => {
    expect(nicknameProblem(nickname)).toBeNull();
  });
});

/** The sample names of docs/05-slovak.md, common Slovak first names, surnames and nicknames. */
const ORDINARY = [
  'Jozef Hruška', 'Mária Kováčová', 'Peter Novák', 'Lucia Sokolová', 'Martin Tomčík', 'Zuzana Bieliková', 'Ján Vlček', 'Katarína Mlynárová',
  'Kubo', 'Peťo', 'Vlk', 'Maťo 7', 'Jožko', 'Ďuro', 'Ľubo', 'Miško', 'Zuzka', 'Katka', 'Štvrtok', 'Vŕba', 'Stĺp', 'Smrť', 'Krtko', 'Janči',
  'Šrek', 'Rýchly Fero', 'Cigán', 'Horváth', 'Nagy', 'Strýko', 'Pingpongista', 'Ľ. Štúr', 'Jan99', 'R2D2', 'Žofka', 'Grék', 'Bača', 'Šlapka', 'Štetka', 'Pico', 'Dlhý',
];

describe('REG-008: ordinary names and nicknames', () => {
  it.each(ORDINARY)('REG-008 AC2, AC13: %j is neither refused nor flagged', (nickname) => {
    expect(nicknameProblem(nickname)).toBeNull();
    expect(oddNicknameReason(nickname)).toBeNull();
  });
});

describe('REG-008: nicknames flagged as not normal', () => {
  it.each([
    ['xkqzvw', 'no_vowel'],
    ['Ššš', 'no_vowel'],
    ['?!', 'no_vowel'],
    ['akqzvwo', 'consonant_run'],
    ['aaaaa', 'repeated_character'],
    ['AaaA', 'repeated_character'],
    ['Kubo....', 'repeated_character'],
    ['123', 'mostly_digits'],
    ['Jo 777', 'mostly_digits'],
  ])('REG-008 AC3, AC13: %j is flagged as %s, and never refused for it', (nickname, reason) => {
    expect(oddNicknameReason(nickname)).toBe(reason);
    expect(nicknameProblem(nickname)).toBeNull();
  });

  it.each(['Jooo', 'akqzvo', 'akqz vwo', 'Jo 77'])('REG-008 AC13: %j is just under the limits', (nickname) => {
    expect(oddNicknameReason(nickname)).toBeNull();
  });
});
