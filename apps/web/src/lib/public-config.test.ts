import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TURNSTILE_TEST_SITE_KEY,
  loadPublicConfig,
  releaseFor,
  reloadPublicConfig,
  resetPublicConfig,
  sentryDsnFor,
  turnstileKeyFor,
  type FetchConfig,
} from './public-config';

function answer(body: unknown, ok = true) {
  return vi.fn<FetchConfig>().mockResolvedValue({ ok, json: () => Promise.resolve(body) });
}

const READY_EMPTY = { status: 'ready', config: { turnstileSiteKey: null, sentryDsn: null, release: null } };

describe('REG-002 AC3 / PLT-006: public config in the browser (#699)', () => {
  beforeEach(() => {
    resetPublicConfig();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('REG-002 AC3: loads the site key and the Sentry address from the server', async () => {
    const fetchConfig = answer({
      turnstileSiteKey: 'made-up-site-key',
      sentryDsn: 'https://k@o0.ingest.example.test/1',
      release: 'abcdef1234567890abcdefabcdefabcdefabcdef',
    });
    await expect(loadPublicConfig(fetchConfig)).resolves.toEqual({
      status: 'ready',
      config: {
        turnstileSiteKey: 'made-up-site-key',
        sentryDsn: 'https://k@o0.ingest.example.test/1',
        release: 'abcdef1234567890abcdefabcdefabcdefabcdef',
      },
    });
  });

  it('REG-002 AC3: asks the server once per page, also for calls made while the request runs', async () => {
    const fetchConfig = answer({ turnstileSiteKey: 'made-up-site-key', sentryDsn: null });
    const [a, b] = await Promise.all([
      loadPublicConfig(fetchConfig),
      loadPublicConfig(fetchConfig),
    ]);
    await loadPublicConfig(fetchConfig);
    expect(a).toBe(b);
    expect(fetchConfig).toHaveBeenCalledTimes(1);
  });

  it('REG-002 AC3: a retry asks with cache no-cache, so a stored empty answer is never reused', async () => {
    const fetchConfig = answer(READY_EMPTY.config);
    await reloadPublicConfig(fetchConfig);
    expect(fetchConfig).toHaveBeenCalledWith(expect.any(AbortSignal), 'no-cache');
  });

  it('REG-002 AC3: the first load does not ask for no-cache', async () => {
    const fetchConfig = answer(READY_EMPTY.config);
    await loadPublicConfig(fetchConfig);
    expect(fetchConfig).toHaveBeenCalledWith(expect.any(AbortSignal), undefined);
  });

  it('REG-002 AC3: "not set up" is an answer: ready, with null values', async () => {
    await expect(
      loadPublicConfig(answer({ turnstileSiteKey: null, sentryDsn: null })),
    ).resolves.toEqual(READY_EMPTY);
    resetPublicConfig();
    await expect(
      loadPublicConfig(answer({ turnstileSiteKey: 42, sentryDsn: '', other: 'x' })),
    ).resolves.toEqual(READY_EMPTY);
  });

  it('REG-002 AC3: "could not load" is its own state, for an error answer, a bad body and a lost connection', async () => {
    await expect(loadPublicConfig(answer({}, false))).resolves.toEqual({ status: 'unavailable' });
    resetPublicConfig();
    await expect(loadPublicConfig(answer(null))).resolves.toEqual({ status: 'unavailable' });
    resetPublicConfig();
    await expect(
      loadPublicConfig(vi.fn().mockRejectedValue(new Error('offline'))),
    ).resolves.toEqual({
      status: 'unavailable',
    });
  });

  it('REG-002 AC3: a failed request is not kept: the next call asks again', async () => {
    await loadPublicConfig(vi.fn().mockRejectedValue(new Error('offline')));
    const working = answer({ turnstileSiteKey: 'made-up-site-key', sentryDsn: null });
    await expect(loadPublicConfig(working)).resolves.toMatchObject({ status: 'ready' });
    expect(working).toHaveBeenCalledTimes(1);
  });

  it('REG-002 AC3: gives up after 5 seconds, aborts the request and does not keep it', async () => {
    vi.useFakeTimers();
    let aborted = false;
    const hanging: FetchConfig = (signal) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          aborted = true;
          reject(new Error('aborted'));
        });
      });
    const pending = loadPublicConfig(hanging);
    await vi.advanceTimersByTimeAsync(4999);
    expect(aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toEqual({ status: 'unavailable' });
    expect(aborted).toBe(true);
    const working = answer({ turnstileSiteKey: 'made-up-site-key', sentryDsn: null });
    await expect(loadPublicConfig(working)).resolves.toMatchObject({ status: 'ready' });
  });

  it('REG-002 AC3: a production build never uses the Cloudflare test key', () => {
    expect(turnstileKeyFor(READY_EMPTY as never, null)).toEqual({ status: 'not-set-up' });
    expect(turnstileKeyFor({ status: 'unavailable' }, null)).toEqual({ status: 'unavailable' });
  });

  it('REG-002 AC3: development uses the test key when the server has none', () => {
    expect(turnstileKeyFor(READY_EMPTY as never, TURNSTILE_TEST_SITE_KEY)).toEqual({
      status: 'key',
      siteKey: TURNSTILE_TEST_SITE_KEY,
    });
    expect(turnstileKeyFor({ status: 'unavailable' }, TURNSTILE_TEST_SITE_KEY)).toEqual({
      status: 'key',
      siteKey: TURNSTILE_TEST_SITE_KEY,
    });
  });

  it('REG-002 AC3: a key from the server wins in both builds', () => {
    const state = {
      status: 'ready',
      config: { turnstileSiteKey: 'made-up-site-key', sentryDsn: null, release: null },
    } as const;
    expect(turnstileKeyFor(state, null)).toEqual({ status: 'key', siteKey: 'made-up-site-key' });
    expect(turnstileKeyFor(state, TURNSTILE_TEST_SITE_KEY)).toEqual({ status: 'key', siteKey: 'made-up-site-key' });
  });

  it('PLT-006: the Sentry address is read only from a ready state', () => {
    const dsn = 'https://k@o0.ingest.example.test/1';
    expect(
      sentryDsnFor({ status: 'ready', config: { turnstileSiteKey: null, sentryDsn: dsn, release: null } }),
    ).toBe(dsn);
    expect(sentryDsnFor({ status: 'unavailable' })).toBeNull();
    expect(sentryDsnFor(READY_EMPTY as never)).toBeNull();
  });

  it('PLT-006 AC3: the version is read only from a ready state', () => {
    const release = 'abcdef1234567890abcdefabcdefabcdefabcdef';
    expect(
      releaseFor({ status: 'ready', config: { turnstileSiteKey: null, sentryDsn: null, release } }),
    ).toBe(release);
    expect(releaseFor({ status: 'unavailable' })).toBeNull();
  });
});
