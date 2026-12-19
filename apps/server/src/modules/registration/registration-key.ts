import { resolveContactFields } from '../tournament/validation.js';
import type { Tournament } from '../tournament/schema.js';

/**
 * REG-001 items 2, 3 and 5 (#1226): whether `tournament`'s registration window is open. There is no key: opening and
 * closing the window is the only gate, and each tournament has its own window. The old key-hash column only marks
 * the window open (its value is never compared or sent).
 */
export function registrationWindowOpen(tournament: Pick<Tournament, 'registrationKeyHash'>): boolean {
  return tournament.registrationKeyHash !== null;
}

/** REG-002 AC1: the optional contact fields `tournament`'s admin enabled for its form. */
export function contactFieldsOf(tournament: Pick<Tournament, 'settings'>): { phone: boolean; email: boolean } {
  return resolveContactFields(tournament.settings);
}
