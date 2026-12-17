import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TURNSTILE_TEST_SITE_KEY,
  loadPublicConfig,
  resetPublicConfig,
  turnstileSiteKeyFor,
} from './public-config';

function answer(body: unknown, ok = true) {
  return vi.fn().mockResolvedValue({ ok, json: () => Promise.resolve(body) });
}

describe('REG-002 AC3 / PLT-006: public config in the browser (#699)', () => {
  beforeEach(() => {
    resetPublicConfig();
  });

  it('REG-002 AC3: loads the site key and the Sentry address from /api/config', async () => {
    const fetchFn = answer({
      turnstileSiteKey: 'made-up-site-key',
      sentryDsn: 'https://k@o0.ingest.example.test/1',
    });
    await expect(loadPublicConfig(fetchFn)).resolves.toEqual({
      turnstileSiteKey: 'made-up-site-key',
      sentryDsn: 'https://k@o0.ingest.example.test/1',
    });
    expect(fetchFn).toHaveBeenCalledWith('/api/config');
  });

  it('REG-002 AC3: asks the server only once per page', async () => {
    const fetchFn = answer({ turnstileSiteKey: 'made-up-site-key', sentryDsn: null });
    const [a, b] = await Promise.all([loadPublicConfig(fetchFn), loadPublicConfig(fetchFn)]);
    await loadPublicConfig(fetchFn);
    expect(a).toBe(b);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('REG-002 AC3: ignores anything but the two known text fields', async () => {
    const fetchFn = answer({ turnstileSiteKey: 42, sentryDsn: '', other: 'x' });
    await expect(loadPublicConfig(fetchFn)).resolves.toEqual({
      turnstileSiteKey: null,
      sentryDsn: null,
    });
  });

  it('REG-002 AC3: gives empty settings when the server fails, and tries again next time', async () => {
    const failing = vi.fn().mockRejectedValue(new Error('offline'));
    await expect(loadPublicConfig(failing)).resolves.toEqual({
      turnstileSiteKey: null,
      sentryDsn: null,
    });
    const notOk = answer({}, false);
    resetPublicConfig();
    await expect(loadPublicConfig(notOk)).resolves.toEqual({
      turnstileSiteKey: null,
      sentryDsn: null,
    });
    const working = answer({ turnstileSiteKey: 'made-up-site-key', sentryDsn: null });
    await expect(loadPublicConfig(working)).resolves.toMatchObject({
      turnstileSiteKey: 'made-up-site-key',
    });
  });

  it('REG-002 AC3: a production build never uses the Cloudflare test key', () => {
    const none = { turnstileSiteKey: null, sentryDsn: null };
    expect(turnstileSiteKeyFor(none, false)).toBeNull();
    expect(turnstileSiteKeyFor(none, true)).toBe(TURNSTILE_TEST_SITE_KEY);
  });

  it('REG-002 AC3: a key from the server wins in both builds', () => {
    const config = { turnstileSiteKey: 'made-up-site-key', sentryDsn: null };
    expect(turnstileSiteKeyFor(config, false)).toBe('made-up-site-key');
    expect(turnstileSiteKeyFor(config, true)).toBe('made-up-site-key');
  });
});
