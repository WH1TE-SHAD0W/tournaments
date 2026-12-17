import type { TFunction } from 'i18next';

/** The "too many attempts" message, with the waiting time in minutes when the server gave one. */
export function rateLimitText(t: TFunction<'admin'>, retryAfterSeconds: number | null): string {
  return retryAfterSeconds === null
    ? t('signIn.error.rateLimited')
    : t('signIn.error.rateLimitedMinutes', { count: Math.ceil(retryAfterSeconds / 60) });
}
