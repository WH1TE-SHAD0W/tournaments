import type { Logger } from '../../lib/logger.js';
import { releaseOf } from '../../lib/release.js';
import { sentryIngestOrigin } from '../../lib/security-headers.js';

/**
 * The only settings the browser may learn from the server (REG-002 AC3, PLT-006).
 * All are public by nature. Adding a name here makes it public: never add a
 * secret, and never build this object by looping over the environment.
 */
export interface PublicConfig {
  turnstileSiteKey: string | null;
  sentryDsn: string | null;
  /** The running version, the full commit SHA of the image; the repository is public. */
  release: string | null;
}

type ConfigEnv = Readonly<Record<string, string | undefined>>;

function clean(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/**
 * The address the browser reports to. It must pass the same check as the page's
 * security policy (`sentryIngestOrigin`: https and a plain host name), otherwise the
 * browser would block the reports. It needs the public key, and it is rebuilt from
 * key, host and path only: an old secret part, a query or a fragment never leaves.
 */
function publicSentryDsn(value: string | null): string | null {
  if (!value || !sentryIngestOrigin(value)) {
    return null;
  }
  try {
    const url = new URL(value);
    const key = url.username;
    if (!key || url.pathname.length <= 1) {
      return null;
    }
    return `https://${key}@${url.host}${url.pathname}`;
  } catch {
    return null;
  }
}

/** Cloudflare's published Turnstile test keys (for example `1x00...AA`): they accept everybody. */
const TURNSTILE_TEST_KEY = /^[123]x0{10,}[A-Z]{2}$/;

export function getPublicConfig(env: ConfigEnv = process.env): PublicConfig {
  return {
    turnstileSiteKey: clean(env.TURNSTILE_SITE_KEY),
    sentryDsn: publicSentryDsn(clean(env.SENTRY_DSN)),
    release: releaseOf(env.APP_RELEASE),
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
  if (env.NODE_ENV === 'production') {
    if (siteKey && TURNSTILE_TEST_KEY.test(siteKey)) {
      problems.push(
        "TURNSTILE_SITE_KEY is one of Cloudflare's published test keys, which accept everybody",
      );
    }
    if (secret && TURNSTILE_TEST_KEY.test(secret)) {
      problems.push(
        "TURNSTILE_SECRET_KEY is one of Cloudflare's published test keys, which accept everybody",
      );
    }
  }
  const dsn = clean(env.SENTRY_DSN);
  if (dsn && !publicSentryDsn(dsn)) {
    problems.push(
      'SENTRY_DSN is not an https address with a public key and a project path, so the web app will not report errors',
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
