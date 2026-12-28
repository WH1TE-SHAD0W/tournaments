/**
 * Matching a player to people in the SSTZ register (DET-004): the name finds the people, the birth year and the sex
 * only order them. Pure: the register's answer, the year of the registration and the tournament's date are arguments
 * (ADR 0005). Dates are `YYYY-MM-DD`; reading the register's own format is the caller's work.
 */

export interface RegistryPlayer {
  name: string;
  /** Null when it was not given or was removed after the event (PRV-003). */
  age: number | null;
  /** Anything but 'M' and 'F' (`other`, none) is not compared (item 5). */
  sex: string | null;
  /** The year in which the player registered; with the age it gives the two possible birth years (item 4). */
  registrationYear: number;
}

export interface RegistryPerson {
  /** The registration number, digits as the register shows them. */
  number: string;
  name: string;
  birthYear: number | null;
  /** From the register's filter for men (item 5); null while it was not asked. */
  sex: 'M' | 'F' | null;
  /** The licence's end date, null when it is missing or could not be read. */
  licenceUntil: string | null;
}

export type NameMatch = 'full' | 'partial';
export type LicenceStatus = 'valid' | 'expired' | 'unknown';

export interface RegistryMatch<P extends RegistryPerson = RegistryPerson> {
  person: P;
  nameMatch: NameMatch;
  /** Years between the person's birth year and the nearer possible one; null when either side is not known. */
  distance: number | null;
  /** Whether the sexes agree; null when one of them is not known or not compared. */
  sexFits: boolean | null;
  licence: LicenceStatus;
}

export interface RegistryMatches<P extends RegistryPerson = RegistryPerson> {
  /** Everyone who matches by name, in the order of items 4 and 5. Empty means no match. */
  matches: RegistryMatch<P>[];
  /** The person to preselect (item 7), always `matches[0]`; null when nobody is ahead of the others. */
  likely: RegistryMatch<P> | null;
  /** Item 8; null when nobody was found. */
  clarity: 'clear' | 'unclear' | null;
  /**
   * The first people are at the same distance and the sex of some of them is not known yet, so the register has to be
   * asked for men (item 5). It does not depend on the player's own sex: the same search is made in every such case.
   */
  needsSex: boolean;
}

/** Item 1: additions after a name that are not part of it. */
const NAME_ADDITIONS: ReadonlySet<string> = new Set(['ml', 'st', 'jr', 'sr']);

/** Letters with a stroke, which Unicode does not split into a letter and a mark. */
const STROKE_LETTERS: Readonly<Record<string, string>> = { ł: 'l', đ: 'd', ø: 'o' };

/**
 * Item 1: the words of a name without case, diacritics and additions, split at spaces, hyphens and commas. Signs around
 * a word (a dot, brackets) are left out; a sign inside a word stays, every kind of apostrophe being the same one.
 */
export function registryNameWords(name: string): string[] {
  return name
    .replace(/[’‘ʼ´`]/g, "'") // first, because NFKD splits `´` into a space and a mark
    .normalize('NFKD')
    .replace(/[\p{M}\p{Cf}]/gu, '')
    .toLowerCase()
    .replace(/[łđø]/g, (letter) => STROKE_LETTERS[letter] ?? letter)
    .split(/[\s,\p{Pd}]+/u)
    .map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
    .filter((word) => word !== '' && !NAME_ADDITIONS.has(word));
}

/** Whether every word of `shorter` is in `longer`, a repeated word as many times as it is repeated. */
function includesWords(longer: readonly string[], shorter: readonly string[]): boolean {
  const left = [...longer];
  return shorter.every((word) => {
    const at = left.indexOf(word);
    if (at === -1) return false;
    left.splice(at, 1);
    return true;
  });
}

/** Item 2: how two names match, or null. A name of one word matches nobody (DET-001 Default). */
function matchNames(a: readonly string[], b: readonly string[]): NameMatch | null {
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  if (shorter.length < 2 || !includesWords(longer, shorter)) return null;
  return shorter.length === longer.length ? 'full' : 'partial';
}

/** A real calendar day written as `YYYY-MM-DD` (`packages/rules` may not use `Date`, ADR 0005). */
function isDate(value: string): boolean {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!parts) return false;
  const [year, month, day] = parts.slice(1).map(Number) as [number, number, number];
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
  return day >= 1 && day <= days;
}

/** Item 6: a licence is valid through its end date. A date that is missing or cannot be read is `unknown`. */
export function licenceStatus(licenceUntil: string | null, onDate: string): LicenceStatus {
  if (licenceUntil === null || !isDate(licenceUntil) || !isDate(onDate)) return 'unknown';
  return licenceUntil >= onDate ? 'valid' : 'expired';
}

/** Item 4: the birth year is the registration's year minus the age, or one less when the birthday was still to come. */
function birthYearDistance(player: RegistryPlayer, birthYear: number | null): number | null {
  if (player.age === null || birthYear === null) return null;
  const later = player.registrationYear - player.age;
  const distance = Math.min(Math.abs(birthYear - later), Math.abs(birthYear - (later - 1)));
  return Number.isFinite(distance) ? distance : null;
}

function sexFits(playerSex: string | null, personSex: 'M' | 'F' | null): boolean | null {
  if (personSex === null || (playerSex !== 'M' && playerSex !== 'F')) return null;
  return playerSex === personSex;
}

/** The player's own sex first, then a sex that is not known, then the other one. */
function sexRank(fits: boolean | null): number {
  if (fits === null) return 1;
  return fits ? 0 : 2;
}

function compareDistance(a: number | null, b: number | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

/** Registration numbers compare as numbers; the text decides only between two that are the same number. */
function compareNumbers(a: string, b: string): number {
  return Number(a) - Number(b) || (a < b ? -1 : a > b ? 1 : 0);
}

/** DET-004: the people of the register's answer who match the player, `onDate` being the tournament's date. */
export function matchRegistry<P extends RegistryPerson>(
  player: RegistryPlayer,
  people: readonly P[],
  onDate: string,
): RegistryMatches<P> {
  const words = registryNameWords(player.name);
  const named = people.flatMap((person): RegistryMatch<P>[] => {
    const nameMatch = matchNames(words, registryNameWords(person.name));
    if (nameMatch === null) return [];
    return [
      {
        person,
        nameMatch,
        distance: birthYearDistance(player, person.birthYear),
        sexFits: sexFits(player.sex, person.sex),
        licence: licenceStatus(person.licenceUntil, onDate),
      },
    ];
  });
  const full = named.filter((match) => match.nameMatch === 'full');
  const matches = full.length > 0 ? full : named;
  if (matches.length === 0) return { matches: [], likely: null, clarity: null, needsSex: false };

  // The sex orders only the people who share the first place by distance (item 5). For the others it may or may not be
  // known, depending on what was searched before, and the order must not depend on that.
  const nearest = matches.map((match) => match.distance).reduce((a, b) => (compareDistance(a, b) <= 0 ? a : b));
  matches.sort(
    (a, b) =>
      compareDistance(a.distance, b.distance) ||
      (a.distance === nearest ? sexRank(a.sexFits) - sexRank(b.sexFits) : 0) ||
      Number(b.licence === 'valid') - Number(a.licence === 'valid') ||
      compareNumbers(a.person.number, b.person.number),
  );

  const [first, second] = matches as [RegistryMatch<P>, ...RegistryMatch<P>[]];
  const ahead =
    second === undefined ||
    first.distance !== second.distance ||
    (first.sexFits === true && second.sexFits === false);
  const leaders = matches.filter((match) => match.distance === nearest);
  const clear =
    full.length === 1 && first.licence === 'valid' && first.distance !== null && first.distance <= 1;
  return {
    matches,
    likely: ahead ? first : null,
    clarity: clear ? 'clear' : 'unclear',
    needsSex: leaders.length > 1 && leaders.some((match) => match.person.sex === null),
  };
}
