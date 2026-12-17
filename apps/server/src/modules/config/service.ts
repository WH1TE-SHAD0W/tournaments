import type { Logger } from '../../lib/logger.js';

/**
 * The only settings the browser may learn from the server (REG-002 AC3, PLT-006).
 * Both are public by nature. Adding a name here makes it public: never add a
 * secret, and never build this object by looping over the environment.
 */
export interface PublicConfig {
  turnstileSiteKey: string | null;
  sentryDsn: string | null;
}

/** The names read, in one place. Any other variable is never touched. */
export const PUBLIC_CONFIG_SOURCES = ['TURNSTILE_SITE_KEY', 'SENTRY_DSN'] as const;

type ConfigEnv = Readonly<Record<string, string | undefined>>;

function clean(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/**
 * The browser reports to Sentry only over https, and a DSN may carry an old
 * secret part (`https://key:secret@host/1`); the secret part is dropped.
 */
function publicSentryDsn(value: string | null): string | null {
  if (!value) {
    return null;
  }
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.hostname.length === 0 || url.pathname.length <= 1) {
      return null;
    }
    url.password = '';
    return url.toString();
  } catch {
    return null;
  }
}

export function getPublicConfig(env: ConfigEnv = process.env): PublicConfig {
  return {
    turnstileSiteKey: clean(env.TURNSTILE_SITE_KEY),
    sentryDsn: publicSentryDsn(clean(env.SENTRY_DSN)),
  };
}

/**
 * Names (never values) of settings that make the browser side unusable. The
 * Turnstile pair must be set together: a secret without a site key refuses every
 * registration, and a site key without a secret does the same.
 */
export function publicConfigProblems(env: ConfigEnv = process.env): string[] {
  const problems: string[] = [];
  const siteKey = clean(env.TURNSTILE_SITE_KEY);
  const secret = clean(env.TURNSTILE_SECRET_KEY);
  if (!secret && !siteKey && env.NODE_ENV === 'production') {
    problems.push(
      'TURNSTILE_SECRET_KEY and TURNSTILE_SITE_KEY are not set in production, so every registration is refused',
    );
  }
  if (secret && !siteKey) {
    problems.push('TURNSTILE_SITE_KEY is missing while TURNSTILE_SECRET_KEY is set');
  }
  if (siteKey && !secret) {
    problems.push('TURNSTILE_SECRET_KEY is missing while TURNSTILE_SITE_KEY is set');
  }
  const dsn = clean(env.SENTRY_DSN);
  if (dsn && !publicSentryDsn(dsn)) {
    problems.push(
      'SENTRY_DSN is not an https address with a project path, so the web app will not report errors',
    );
  }
  return problems;
}

/** Say once at start, by name and without any value, what is wrong. */
export function announcePublicConfigProblems(logger: Logger, env: ConfigEnv = process.env): void {
  for (const problem of publicConfigProblems(env)) {
    logger.error(`Public config: ${problem}`);
  }
}
