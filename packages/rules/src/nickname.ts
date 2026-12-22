import { EXCLUDED_FOLDED, WORDS_CS, WORDS_EN, WORDS_SK } from './nicknameWordList.js';

/**
 * Nickname checks (REG-008 items 2, 3, 10, 13 and 15), shared by the registration form and the server. Pure: whether
 * another player already uses the name is the server's check, made with `nicknameKey`.
 */
export const NICKNAME_MIN_LENGTH = 2;
export const NICKNAME_MAX_LENGTH = 30;

/**
 * The form a nickname is stored in (item 10): trimmed, runs of spaces collapsed to one. Invisible
 * characters are dropped, because they would let two nicknames that look the same pass the clash check; then letters
 * are composed (NFC), so an accented letter counts as one character. Normalising twice changes nothing.
 */
export function normaliseNickname(raw: string): string {
  return raw
    .replace(/[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Cs}\u2800]/gu, '') // U+2800 is the blank braille pattern
    .replace(/\s+/gu, ' ')
    .replace(/\p{Cc}/gu, '')
    .normalize('NFC')
    .replace(/ +/g, ' ')
    .trim();
}

function fold(value: string): string {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Two names with the same key are one name (item 2): case, diacritics and extra spaces are ignored. */
export function nicknameKey(name: string): string {
  return fold(normaliseNickname(name));
}

const DIGITS: Readonly<Record<string, string>> = { '0': 'o', '3': 'e', '4': 'a', '5': 's', '7': 't' };

/**
 * Item 15's folding: lower case, no diacritics, the digit swaps, and every other character that is not a letter
 * `a`-`z` separating words. `1` is read once as `i` and once as `l`, so a text has one or two foldings. Each folding
 * is its words joined by single spaces ('' when it holds no letter).
 */
export function foldNicknameWords(text: string): string[] {
  const base = text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[03457]/g, (digit) => DIGITS[digit] ?? digit);
  const variants = base.includes('1') ? [base.replaceAll('1', 'i'), base.replaceAll('1', 'l')] : [base];
  return [...new Set(variants.map((variant) => variant.replace(/[^a-z]+/g, ' ').trim()))];
}

interface WordList {
  /** Folded entries of 3 letters or more: refused as consecutive whole words of the nickname. */
  readonly phrases: ReadonlySet<string>;
  /** Every folded entry with separators removed: refused when it is the whole nickname with separators removed. */
  readonly whole: ReadonlySet<string>;
}

/** Item 15: the union of the three vendored lists, folded once at load, without the excluded entries. */
function loadWordList(): WordList {
  const excluded = new Set(EXCLUDED_FOLDED);
  const phrases = new Set<string>();
  const whole = new Set<string>();
  for (const entry of [...WORDS_CS, ...WORDS_EN, ...WORDS_SK]) {
    for (const folded of foldNicknameWords(entry)) {
      if (folded === '' || excluded.has(folded)) continue;
      const joined = folded.replaceAll(' ', '');
      whole.add(joined);
      if (joined.length >= 3) phrases.add(folded);
    }
  }
  return { phrases, whole };
}

const WORD_LIST = loadWordList();

/** Item 15: some folding of the nickname holds a folded entry as consecutive whole words, or is one without separators. */
function isOffensive(nickname: string): boolean {
  const { phrases, whole } = WORD_LIST;
  return foldNicknameWords(nickname).some((folded) => {
    if (folded === '') return false;
    const words = folded.split(' ');
    if (whole.has(words.join(''))) return true;
    for (let start = 0; start < words.length; start += 1) {
      for (let end = start + 1; end <= words.length; end += 1) {
        if (phrases.has(words.slice(start, end).join(' '))) return true;
      }
    }
    return false;
  });
}

export type NicknameProblem = 'too_short' | 'too_long' | 'offensive';

/** Why a nickname is refused (items 2 and 15), or null when it is allowed. Length counts characters, as Postgres does. */
export function nicknameProblem(raw: string): NicknameProblem | null {
  const nickname = normaliseNickname(raw);
  const length = [...nickname].length;
  if (length < NICKNAME_MIN_LENGTH || nicknameKey(nickname).trim() === '') return 'too_short';
  if (length > NICKNAME_MAX_LENGTH) return 'too_long';
  return isOffensive(nickname) ? 'offensive' : null;
}

export type OddNicknameReason = 'repeated_character' | 'mostly_digits' | 'no_vowel' | 'consonant_run';

/** Item 13's vowels: a e i o u y in any accented form, and the syllabic r l ŕ ĺ. */
function isVowel(letter: string): boolean {
  return 'rlŕĺ'.includes(letter) || 'aeiouy'.includes(fold(letter));
}

/**
 * Items 3 and 13: why a nickname does not look like a normal one, or null when it does. Only a warning for the admin,
 * never a refusal. When several reasons apply, the first in the order below is given. A run of consonants ends at a
 * vowel (r and l included) or at anything that is not a letter.
 */
export function oddNicknameReason(raw: string): OddNicknameReason | null {
  const characters = [...normaliseNickname(raw).toLowerCase()];
  let letters = 0;
  let digits = 0;
  let vowels = 0;
  let repeats = 0;
  let longestRepeat = 0;
  let consonants = 0;
  let longestConsonants = 0;
  let previous: string | null = null;
  for (const character of characters) {
    repeats = character === previous ? repeats + 1 : 1;
    longestRepeat = Math.max(longestRepeat, repeats);
    previous = character;
    const letter = /\p{L}/u.test(character);
    const vowel = letter && isVowel(character);
    if (letter) letters += 1;
    if (vowel) vowels += 1;
    if (/\p{N}/u.test(character)) digits += 1;
    consonants = letter && !vowel ? consonants + 1 : 0;
    longestConsonants = Math.max(longestConsonants, consonants);
  }
  if (longestRepeat >= 4) return 'repeated_character';
  if (digits > letters) return 'mostly_digits';
  if (vowels === 0) return 'no_vowel';
  if (longestConsonants >= 5) return 'consonant_run';
  return null;
}
