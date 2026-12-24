import { api } from './rpc';

/**
 * Public settings the server hands to the browser at start (#699): the Turnstile
 * site key, the web Sentry address and the running version. They come from `GET /api/config`, so one
 * image works on staging and in production. Nothing about players or the
 * tournament is in that answer.
 */
export interface PublicConfig {
  turnstileSiteKey: string | null;
  sentryDsn: string | null;
  /** The version the server runs, for error reports (PLT-006 item 3). */
  release: string | null;
}

/**
 * Two different things can be wrong, and the screens must tell them apart:
 * - `ready` with a null value: the server answered and that setting is not set up;
 * - `unavailable`: no usable answer arrived (offline, timeout, error). Trying again may help.
 */
export type PublicConfigState =
  { status: 'ready'; config: PublicConfig } | { status: 'unavailable' };

/** What the registration form does with the site key. */
export type TurnstileKey =
  { status: 'key'; siteKey: string } | { status: 'not-set-up' } | { status: 'unavailable' };

/** Cloudflare's published test key: it accepts everybody. Development only. */
export const TURNSTILE_TEST_SITE_KEY = '1x00000000000000000000AA';

/** Give up waiting after this long, so a hanging request never blocks the page. */
export const PUBLIC_CONFIG_TIMEOUT_MS = 5000;

/** Fetch the raw answer (the typed client by default; tests give their own). */
export type FetchConfig = (
  signal: AbortSignal,
  cache?: RequestCache,
) => Promise<{ ok: boolean; json: () => Promise<unknown> }>;

const defaultFetchConfig: FetchConfig = (signal, cache) =>
  api.api.config.$get(undefined, { init: { signal, cache } });

let loaded: PublicConfigState | null = null;
let inFlight: Promise<PublicConfigState> | null = null;

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

async function request(
  fetchConfig: FetchConfig,
  timeoutMs: number,
  cache?: RequestCache,
): Promise<PublicConfigState> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchConfig(controller.signal, cache);
    if (!res.ok) {
      return { status: 'unavailable' };
    }
    const body = (await res.json()) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return { status: 'unavailable' };
    }
    return {
      status: 'ready',
      config: {
        turnstileSiteKey: text(body.turnstileSiteKey),
        sentryDsn: text(body.sentryDsn),
        release: text(body.release),
      },
    };
  } catch {
    return { status: 'unavailable' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Load the settings once per page. An answer is kept; a failed, timed out or
 * hanging request is not, so the next call asks again. Calls made while a
 * request runs share it.
 */
export function loadPublicConfig(
  fetchConfig: FetchConfig = defaultFetchConfig,
  timeoutMs: number = PUBLIC_CONFIG_TIMEOUT_MS,
  cache?: RequestCache,
): Promise<PublicConfigState> {
  if (loaded) {
    return Promise.resolve(loaded);
  }
  if (!inFlight) {
    inFlight = request(fetchConfig, timeoutMs, cache).then((state) => {
      inFlight = null;
      if (state.status === 'ready') {
        loaded = state;
      }
      return state;
    });
  }
  return inFlight;
}

/**
 * Ask the server again (the retry button): a kept answer is dropped first, so a "not set up" answer
 * is asked for once more and a changed setting is seen.
 */
export function reloadPublicConfig(
  fetchConfig: FetchConfig = defaultFetchConfig,
  timeoutMs: number = PUBLIC_CONFIG_TIMEOUT_MS,
): Promise<PublicConfigState> {
  loaded = null;
  inFlight = null;
  // 'no-cache': the browser must not answer with the empty answer it stored before.
  return loadPublicConfig(fetchConfig, timeoutMs, 'no-cache');
}

/** Forget everything loaded (tests). */
export function resetPublicConfig(): void {
  loaded = null;
  inFlight = null;
}

/**
 * The key for the registration form. `testKey` is Cloudflare's test key in a development build and
 * `null` in a production build (the caller decides with `import.meta.env.DEV`, so the test key is not
 * in the production bundle). Without a key from the server: a development build uses the test key,
 * a production build says "not set up" (after a good answer) or "could not load" (no answer).
 */
export function turnstileKeyFor(state: PublicConfigState, testKey: string | null): TurnstileKey {
  if (state.status === 'ready' && state.config.turnstileSiteKey) {
    return { status: 'key', siteKey: state.config.turnstileSiteKey };
  }
  if (testKey) {
    return { status: 'key', siteKey: testKey };
  }
  return state.status === 'unavailable' ? { status: 'unavailable' } : { status: 'not-set-up' };
}

/** The address Sentry reports to, or null (not set up, or not loaded). */
export function sentryDsnFor(state: PublicConfigState): string | null {
  return state.status === 'ready' ? state.config.sentryDsn : null;
}

/** The version error reports carry, or null (development, or not loaded). */
export function releaseFor(state: PublicConfigState): string | null {
  return state.status === 'ready' ? state.config.release : null;
}
