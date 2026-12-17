import { hashPassword } from 'better-auth/crypto';
import { ADMIN_PASSWORD_MAX_LENGTH, ADMIN_PASSWORD_MIN_LENGTH } from '../../lib/env.js';

/** Better Auth stores `salt:key` as lowercase hex (16-byte salt, 64-byte key). */
export const HASHED_PASSWORD_SQL_PATTERN = '^[0-9a-f]{32}:[0-9a-f]{128}$';

/** Better Auth compares emails in lower case, so accounts must be stored that way. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Throws with the variable or field name only, never the value. */
export function assertPasswordLength(password: string, label: string): void {
  if (password.length < ADMIN_PASSWORD_MIN_LENGTH) {
    throw new Error(`${label} must be at least ${ADMIN_PASSWORD_MIN_LENGTH} characters`);
  }
  if (password.length > ADMIN_PASSWORD_MAX_LENGTH) {
    throw new Error(`${label} must be at most ${ADMIN_PASSWORD_MAX_LENGTH} characters`);
  }
}

/** Hash with Better Auth's own function, so its sign-in can verify the result. */
export function hashAdminPassword(password: string): Promise<string> {
  return hashPassword(password);
}

/**
 * Drizzle's error text contains the query's values (an address, a password hash), so a database
 * failure is reduced to its five-character Postgres code before it is logged or rethrown.
 */
export function safeDbErrorCode(err: unknown): string {
  const candidates = [(err as { cause?: { code?: unknown } })?.cause?.code, (err as { code?: unknown })?.code];
  for (const code of candidates) {
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) {
      return code;
    }
  }
  return 'UNKNOWN';
}
