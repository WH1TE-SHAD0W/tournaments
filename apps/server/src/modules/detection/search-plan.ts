import { matchRegistry, registryNameWords, type RegistryPlayer } from '@tournaments/rules';
import { REGISTER_PAGE_SIZE, type RegisterQuery } from './register.js';
import type { DetectedPerson, RegistrySearch } from './schema.js';

/** At most this many words of a name are searched (DET-002 item 5). */
const MAX_WORDS = 3;

/** A stored answer, as the plan reads it. */
export type StoredSearch = Pick<RegistrySearch, 'word' | 'people' | 'foundCount' | 'menNumbers'>;

export type SearchStep =
  /** This is not in the cache and has to be asked. */
  | { kind: 'search'; query: RegisterQuery }
  /** Everything needed is known: the people to match, each once, with the sex where it is known. */
  | { kind: 'people'; people: DetectedPerson[] }
  /** The register cannot tell: never "no match" (DET-002 item 6, DET-001 Default). */
  | { kind: 'manual_review'; reason: 'TOO_MANY' | 'NAME_TOO_SHORT' };

/** The words to search, the last one first (DET-002 item 1), each once. */
function searchedWords(name: string): string[] {
  return [...new Set(registryNameWords(name).reverse())].slice(0, MAX_WORDS);
}

/** DET-002 item 6: the full name with the last word first, then as it was typed. */
function fullNames(name: string): string[] {
  const words = registryNameWords(name);
  if (words.length < 2) return [];
  return [...new Set([[words.at(-1)!, ...words.slice(0, -1)].join(' '), words.join(' ')])];
}

/** Every text a name can be searched by, so their answers can be read together or removed (DET-009 item 6). */
export function searchTerms(name: string): string[] {
  return [...new Set([...registryNameWords(name), ...fullNames(name)])];
}

const isTooMany = (answer: StoredSearch) => answer.foundCount > REGISTER_PAGE_SIZE;

/** The people of several answers, each registration number once. */
function mergePeople(answers: readonly StoredSearch[]): DetectedPerson[] {
  const byNumber = new Map<string, DetectedPerson>();
  for (const answer of answers) {
    const men = answer.menNumbers === null ? null : new Set(answer.menNumbers);
    for (const person of answer.people) {
      const known = byNumber.get(person.number);
      const sex = men === null ? null : men.has(person.number) ? 'M' : 'F';
      if (!known) byNumber.set(person.number, { ...person, sex });
      else if (known.sex === null) known.sex = sex;
    }
  }
  return [...byNumber.values()];
}

/**
 * DET-002 and DET-004 item 5: what to do next for a player, from the answers known so far (by searched text). The caller
 * asks what is missing, stores the answer and calls again; a player is done after at most a few steps. Pure, so a
 * restart in the middle loses nothing.
 */
export function nextSearchStep(player: RegistryPlayer, stored: ReadonlyMap<string, StoredSearch>, onDate: string): SearchStep {
  const words = registryNameWords(player.name);
  if (words.length < 2) return { kind: 'manual_review', reason: 'NAME_TOO_SHORT' };
  const hasFullMatch = (answers: readonly StoredSearch[]) =>
    matchRegistry(player, mergePeople(answers), onDate).matches[0]?.nameMatch === 'full';

  const complete: StoredSearch[] = [];
  for (const word of searchedWords(player.name)) {
    const answer = stored.get(word);
    if (!answer) return { kind: 'search', query: { term: word, menOnly: false } };
    if (isTooMany(answer)) continue;
    complete.push(answer);
    if (words.length === 2 || hasFullMatch(complete)) break;
  }
  if (complete.length === 0) {
    for (const fullName of fullNames(player.name)) {
      const answer = stored.get(fullName);
      if (!answer) return { kind: 'search', query: { term: fullName, menOnly: false } };
      if (isTooMany(answer) || !hasFullMatch([answer])) continue;
      complete.push(answer);
      break;
    }
    if (complete.length === 0) return { kind: 'manual_review', reason: 'TOO_MANY' };
  }

  const people = mergePeople(complete);
  // Whoever shares two words of a longer name is a partial match, and may stand only in the lists that were cut off or
  // never asked. With two such words an empty result proves nothing; with one, the other word was searched in full.
  const searched = new Set(complete.map((answer) => answer.word));
  const unsearched = new Set(words.filter((word) => !searched.has(word)));
  const { matches, needsSex } = matchRegistry(player, people, onDate);
  if (matches.length === 0 && unsearched.size >= 2) return { kind: 'manual_review', reason: 'TOO_MANY' };
  if (needsSex) {
    const nearest = matches[0]!.distance;
    const unknown = new Set(matches.filter((m) => m.distance === nearest && m.person.sex === null).map((m) => m.person.number));
    const ask = complete.find((answer) => answer.menNumbers === null && answer.people.some((p) => unknown.has(p.number)));
    if (ask) return { kind: 'search', query: { term: ask.word, menOnly: true } };
  }
  return { kind: 'people', people };
}
