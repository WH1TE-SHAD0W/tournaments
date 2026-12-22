import { NICKNAME_BLOCKLIST } from './nicknameBlocklist.js';

/**
 * Nickname checks (REG-008 items 2, 3, 10, 12 and 13), shared by the registration form and the server. Pure: whether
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

/** Item 12: one of its words, or the whole nickname with spaces removed, is a listed word. */
function isOffensive(nickname: string): boolean {
  const key = nicknameKey(nickname);
  return [...key.split(/[^\p{L}\p{N}]+/u), key.replaceAll(' ', '')].some((word) => NICKNAME_BLOCKLIST.has(word));
}

export type NicknameProblem = 'too_short' | 'too_long' | 'offensive';

/** Why a nickname is refused (items 2 and 12), or null when it is allowed. Length counts characters, as Postgres does. */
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
