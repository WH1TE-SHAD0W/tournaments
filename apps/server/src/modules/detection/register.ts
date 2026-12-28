import { registryNameWords } from '@tournaments/rules';
import type { RegisteredPerson } from './schema.js';

/** The most people one answer of the register holds (DET-002 item 4). */
export const REGISTER_PAGE_SIZE = 240;

/** Why a search failed, as the log and the manual review name it (DET-003 item 8). Codes only, never the register's text. */
export const REGISTER_FAILURES = ['RATE_LIMITED', 'SESSION_EXPIRED', 'REFUSED', 'UNAVAILABLE', 'TIMEOUT', 'FORMAT_CHANGED'] as const;
export type RegisterFailure = (typeof REGISTER_FAILURES)[number];

/** A failed search. Its message is the code, so no log or error report can carry the searched word or a name (PRV-005). */
export class RegisterError extends Error {
  constructor(
    readonly reason: RegisterFailure,
    /** How long the register asked us to wait (`Retry-After`), when it did (DET-003 item 3). */
    readonly retryAfterMs: number | null = null,
  ) {
    super(reason);
    this.name = 'RegisterError';
  }
}

/** Everything the register is ever asked: a word or a full name, and its filter for men (DET-003 item 6). */
export interface RegisterQuery {
  term: string;
  menOnly: boolean;
}

export interface RegisterAnswer {
  /** How many people the register says it found. */
  foundCount: number;
  /** How many the answer lists, at most `REGISTER_PAGE_SIZE`: the same person listed twice counts twice. */
  listedCount: number;
  /** The listed people, each registration number once. */
  people: RegisteredPerson[];
}

/**
 * A register of players, whoever runs it: the SSTZ's, a fake one for development and tests, later perhaps an export
 * (DET-001 Default). A failure is always a `RegisterError`, never an empty answer (DET-005 item 2).
 */
export interface PlayerRegister {
  search(query: RegisterQuery): Promise<RegisterAnswer>;
}

/** The fake's people: invented, with namesakes, a woman's surname that holds a man's, and licences of every kind. */
export const FAKE_PEOPLE: ReadonlyArray<RegisteredPerson & { sex: 'M' | 'F' }> = [
  { number: '900001', name: 'Vlček Ján', birthYear: 1990, club: 'STK Lipová', licenceUntil: '2027-06-30', sex: 'M' },
  { number: '900002', name: 'Vlček Ján', birthYear: 2012, club: 'STK Lipová', licenceUntil: '2027-06-30', sex: 'M' },
  { number: '900003', name: 'Vlčeková Jana', birthYear: 1990, club: 'STO Dolná', licenceUntil: '2027-06-30', sex: 'F' },
  { number: '900004', name: 'Kováčová Mlynárová Mária', birthYear: 1996, club: 'STO Dolná', licenceUntil: '2027-06-30', sex: 'F' },
  { number: '900005', name: 'Hruška Jozef', birthYear: 1985, club: 'ŠKST Horná', licenceUntil: '2024-06-30', sex: 'M' },
  { number: '900006', name: 'Novák Peter', birthYear: 1979, club: null, licenceUntil: null, sex: 'M' },
];

export interface FakeRegister extends PlayerRegister {
  /** Every query it was asked, in order. */
  readonly queries: RegisterQuery[];
}

/**
 * A register in memory that answers like the real one: it looks for the text anywhere in the name, surname first,
 * without case and diacritics, and gives at most 240 people. `fail` may throw instead of answering.
 */
export function createFakeRegister(
  people: ReadonlyArray<RegisteredPerson & { sex: 'M' | 'F' }> = FAKE_PEOPLE,
  fail?: (query: RegisterQuery) => void,
): FakeRegister {
  const queries: RegisterQuery[] = [];
  return {
    queries,
    async search(query) {
      queries.push({ ...query });
      fail?.(query);
      const found = people.filter((p) => registryNameWords(p.name).join(' ').includes(query.term) && (!query.menOnly || p.sex === 'M'));
      return {
        foundCount: found.length,
        listedCount: Math.min(found.length, REGISTER_PAGE_SIZE),
        people: found.slice(0, REGISTER_PAGE_SIZE).map(({ number, name, birthYear, club, licenceUntil }) => ({ number, name, birthYear, club, licenceUntil })),
      };
    },
  };
}
