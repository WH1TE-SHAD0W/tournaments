import { and, eq, isNotNull, lt, lte } from 'drizzle-orm';
import type { Db } from './db.js';
import { errorClass, errorCode } from './error-info.js';
import { createLogger, type Logger } from './logger.js';
import { session, verification } from '../modules/auth/schema.js';
import { registrySearches } from '../modules/detection/schema.js';
import { rateLimits } from '../modules/rate-limit/schema.js';
import { DELETED_TOKEN_HASH, players } from '../modules/registration/schema.js';

/** Rate-limit counters are removed this long after their window started; every window the app uses is shorter. */
export const RATE_LIMIT_RETENTION_MS = 24 * 60 * 60 * 1000;
const CLEAN_EVERY_MS = 10 * 60 * 1000;
const CLEAN_FIRST_AFTER_MS = 1000;

/**
 * Removes the rows nobody needs any more (PRV-003 item 4): rate-limit counters 24 hours after their window started,
 * and sessions, verification codes and answers of the SSTZ register (DET-009 item 4) once they have expired. Stored replies have their own timer
 * (`startIdempotencyPruning`). Also clears the encrypted link copy of a deleted player (PRV-004 item 1): an older version of
 * the app, running after a rollback or during a deploy, deletes a player without knowing that column. Each table is tried even when another one fails; the first error is thrown at the end.
 */
export async function removeExpiredRows(db: Db, now: Date = new Date()): Promise<void> {
  const results = await Promise.allSettled([
    db.delete(rateLimits).where(lt(rateLimits.windowStart, new Date(now.getTime() - RATE_LIMIT_RETENTION_MS))),
    db.delete(session).where(lt(session.expiresAt, now)),
    db.delete(verification).where(lt(verification.expiresAt, now)),
    db.delete(registrySearches).where(lte(registrySearches.expiresAt, now)),
    db
      .update(players)
      .set({ personalTokenEncrypted: null })
      .where(and(eq(players.personalTokenHash, DELETED_TOKEN_HASH), isNotNull(players.personalTokenEncrypted))),
  ]);
  const failed = results.find((result) => result.status === 'rejected');
  if (failed) throw failed.reason;
}

/**
 * Runs `removeExpiredRows` shortly after start and then every 10 minutes, also when there is no traffic. The timers are
 * unref'd, so they never keep the process alive. A failed run logs its error code only; the next run tries again.
 */
export function startExpiredRowCleanup(
  db: Db,
  options: { everyMs?: number; firstAfterMs?: number; logger?: Pick<Logger, 'warn'> } = {},
): { stop(): void } {
  const logger = options.logger ?? createLogger();
  const run = () => {
    if ((db.$client as { ended?: boolean }).ended) return; // the pool is closed: shutting down
    removeExpiredRows(db).catch((err: unknown) => {
      logger.warn('expired row clean-up failed', { code: errorCode(err) ?? errorClass(err) });
    });
  };
  const first = setTimeout(run, options.firstAfterMs ?? CLEAN_FIRST_AFTER_MS);
  const every = setInterval(run, options.everyMs ?? CLEAN_EVERY_MS);
  first.unref();
  every.unref();
  return {
    stop() {
      clearTimeout(first);
      clearInterval(every);
    },
  };
}
