import { createHash, timingSafeEqual } from 'node:crypto';
import { resolveContactFields } from '../tournament/validation.js';
import type { Tournament } from '../tournament/schema.js';

/**
 * REG-001 items 2, 3 and 5: whether `tournament`'s registration window is open and `rawKey` is its key.
 * Each tournament has its own window and key hash, so a key of another tournament is a wrong key here
 * (the closed page; a submission is refused). Compared by hash in constant time; the key is never logged.
 */
export function checkRegistrationKey(
  tournament: Pick<Tournament, 'registrationKeyHash'>,
  rawKey: string | undefined,
): { open: boolean; valid: boolean } {
  const stored = tournament.registrationKeyHash;
  const open = stored !== null;
  if (!stored || !rawKey) return { open, valid: false };
  const storedBuf = Buffer.from(stored, 'hex');
  const inputBuf = Buffer.from(createHash('sha256').update(rawKey).digest('hex'), 'hex');
  if (storedBuf.length !== inputBuf.length) {
    timingSafeEqual(storedBuf, storedBuf); // the same work either way
    return { open, valid: false };
  }
  return { open, valid: timingSafeEqual(storedBuf, inputBuf) };
}

/** REG-002 AC1: the optional contact fields `tournament`'s admin enabled for its form. */
export function contactFieldsOf(tournament: Pick<Tournament, 'settings'>): { phone: boolean; email: boolean } {
  return resolveContactFields(tournament.settings);
}
