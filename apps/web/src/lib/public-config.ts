/**
 * Public settings the server hands to the browser at start (#699): the Turnstile
 * site key and the web Sentry address. They come from `GET /api/config`, so one
 * image works on staging and in production. Nothing about players or the
 * tournament is in that answer.
 */
export interface PublicConfig {
  turnstileSiteKey: string | null;
  sentryDsn: string | null;
}

/** Cloudflare's published test key: it accepts everybody. Development only. */
export const TURNSTILE_TEST_SITE_KEY = '1x00000000000000000000AA';

const EMPTY_CONFIG: PublicConfig = { turnstileSiteKey: null, sentryDsn: null };

type FetchLike = (input: string) => Promise<Pick<Response, 'ok' | 'json'>>;

let cached: Promise<PublicConfig> | null = null;

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

async function fetchPublicConfig(fetchFn: FetchLike): Promise<PublicConfig | null> {
  try {
    const res = await fetchFn('/api/config');
    if (!res.ok) {
      return null;
    }
    const body = (await res.json()) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return null;
    }
    return { turnstileSiteKey: text(body.turnstileSiteKey), sentryDsn: text(body.sentryDsn) };
  } catch {
    return null;
  }
}

/**
 * Load the settings once per page. A failed load is not kept, so the next call
 * tries again; callers get empty settings meanwhile (no key, no reporting).
 */
export function loadPublicConfig(fetchFn: FetchLike = (url) => fetch(url)): Promise<PublicConfig> {
  if (!cached) {
    const pending = fetchPublicConfig(fetchFn).then((config) => {
      if (!config) {
        cached = null;
        return EMPTY_CONFIG;
      }
      return config;
    });
    cached = pending;
  }
  return cached;
}

/** Forget the loaded settings (tests). */
export function resetPublicConfig(): void {
  cached = null;
}

/**
 * The site key the registration form shows. A production build never falls back
 * to Cloudflare's test key: with no key it returns null and the form shows its
 * existing Turnstile error state. In development the test key is used.
 */
export function turnstileSiteKeyFor(config: PublicConfig, isDevelopment: boolean): string | null {
  if (config.turnstileSiteKey) {
    return config.turnstileSiteKey;
  }
  return isDevelopment ? TURNSTILE_TEST_SITE_KEY : null;
}
