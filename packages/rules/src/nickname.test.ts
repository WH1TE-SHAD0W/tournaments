import { describe, expect, it } from 'vitest';
import { nicknameKey, nicknameProblem, normaliseNickname, oddNicknameReason } from './nickname';
import { NICKNAME_BLOCKLIST } from './nicknameBlocklist';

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
    expect(nicknameProblem(`deb${blank}il`)).toBe('offensive');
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

  it.each(['debil', 'DEBIL', 'Débil', 'Veľký debil', 'debil-7', 'ｄｅｂｉｌ', 'd e b i l'])('REG-008 AC12: %j holds a listed word', (nickname) => {
    expect(nicknameProblem(nickname)).toBe('offensive');
  });

  it('REG-008 AC12: a word that only contains a listed one passes', () => {
    expect(nicknameProblem('Debilovič')).toBeNull();
    expect(nicknameProblem('Kokoška')).toBeNull();
  });

  it('REG-008 AC12: every listed word is folded, so it can match', () => {
    expect([...NICKNAME_BLOCKLIST].filter((word) => nicknameKey(word) !== word || nicknameProblem(word) !== 'offensive')).toEqual([]);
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
