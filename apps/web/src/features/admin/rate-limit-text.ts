import type { TFunction } from 'i18next';

/**
 * The "too many attempts" message with the waiting time the server gave: seconds below a minute
 * (Better Auth's default window is 10 seconds), whole minutes from there.
 */
export function rateLimitText(t: TFunction<'admin'>, retryAfterSeconds: number | null): string {
  if (retryAfterSeconds === null) return t('signIn.error.rateLimited');
  if (retryAfterSeconds < 60) {
    return t('signIn.error.rateLimitedSeconds', { count: Math.max(1, Math.ceil(retryAfterSeconds)) });
  }
  return t('signIn.error.rateLimitedMinutes', { count: Math.ceil(retryAfterSeconds / 60) });
}

/** The "server is busy" message (SERVER_BUSY, 503 with Retry-After): seconds, because the queue clears quickly. */
export function busyText(t: TFunction<'admin'>, retryAfterSeconds: number | null): string {
  if (retryAfterSeconds === null) return t('signIn.error.busy');
  return t('signIn.error.busySeconds', { count: Math.max(1, Math.ceil(retryAfterSeconds)) });
}
