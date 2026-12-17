import { AppError, ERROR_CODES } from '../../lib/errors.js';

/** The lock lasts 2 minutes without a tap from the locking device (SCO-004 AC1). */
export const MATCH_LOCK_TTL_MS = 2 * 60 * 1000;

/** How long a start waits for the queue lock before it gives up with a retryable error. */
export const START_LOCK_TIMEOUT_MS = 3000;

/** 503 SERVER_BUSY: the locks were not free in time (Postgres 55P03). Nothing was changed; the phone may retry. */
export class MatchBusyError extends AppError {
  constructor() {
    super(503, ERROR_CODES.SERVER_BUSY);
    this.name = 'MatchBusyError';
  }
}
