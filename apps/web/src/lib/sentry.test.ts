import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Breadcrumb, ErrorEvent } from '@sentry/react';

const init = vi.hoisted(() => vi.fn());
vi.mock('@sentry/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/react')>()),
  init,
}));

import { initSentry } from './sentry';
import { scrubBreadcrumb, scrubEvent, scrubUrl } from './sentry-scrub';

const TOKEN = 'k3Jx9Qw2Lm8Zp4Rt7Vb1NcYs6Hd0AeFg';

describe('PLT-006 AC1: SPA Sentry set-up (SPA half)', () => {
  beforeEach(() => init.mockClear());

  it('PLT-006 AC1: without a DSN Sentry stays completely off', () => {
    expect(initSentry({})).toBe(false);
    expect(initSentry({ VITE_SENTRY_DSN: '   ' })).toBe(false);
    expect(initSentry({ VITE_SENTRY_DSN: 'not a url' })).toBe(false);
    expect(init).not.toHaveBeenCalled();
  });

  it('PLT-006 AC1/AC2: with a DSN it starts with no default PII, tracing or replay and a filter', () => {
    expect(initSentry({ VITE_SENTRY_DSN: 'https://ingest.example.test/1' })).toBe(true);
    const options = init.mock.calls[0]![0] as Record<string, unknown>;
    expect(options.dataCollection).toMatchObject({
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
    });
    expect(options.tracesSampleRate).toBe(0);
    expect(options.replaysSessionSampleRate).toBe(0);
    expect(options.replaysOnErrorSampleRate).toBe(0);
    expect(typeof options.beforeSend).toBe('function');
    expect(typeof options.beforeBreadcrumb).toBe('function');
    const names = (options.integrations as Array<{ name: string }>).map((i) => i.name);
    expect(names.join(',')).not.toMatch(/replay|tracing|feedback/i);
  });
});

describe('PLT-006 AC2: beforeSend filter (SPA half)', () => {
  it('PLT-006 AC2: the token in /player?token= never survives, nor any query string', () => {
    expect(scrubUrl(`https://app.example.test/player?token=${TOKEN}&x=1#frag`)).toBe('/player');
    expect(scrubUrl(`/player?t=${TOKEN}`)).toBe('/player');
  });

  it('PLT-006 AC2: token path segments are masked', () => {
    expect(scrubUrl(`/register/confirmation/${TOKEN}`)).toBe('/register/confirmation/[redacted]');
    expect(scrubUrl(`https://app.example.test/api/thing/${TOKEN}?a=b`)).toBe('/api/thing/[redacted]');
  });

  it('PLT-006 AC2: events lose cookies, bodies, query strings, headers, user and extra', () => {
    const event = {
      message: `Zlyhalo pre jan.novak@example.test na /player?token=${TOKEN}`,
      user: { username: 'Ján Novák', ip_address: '10.0.0.1' },
      extra: { player: 'Mária Kováčová' },
      request: {
        url: `https://app.example.test/register/confirmation/${TOKEN}?x=1`,
        method: 'POST',
        cookies: { session: 'abc' },
        query_string: `token=${TOKEN}`,
        data: { name: 'Ján Novák' },
        headers: { Cookie: 'a=b', Referer: `https://app.example.test/player?token=${TOKEN}` },
      },
      exception: {
        values: [
          {
            type: 'Error',
            value: `bad +421 900 123 456 ?token=${TOKEN}`,
            stacktrace: { frames: [{ filename: `https://app.example.test/assets/a.js?t=${TOKEN}` }] },
          },
        ],
      },
      breadcrumbs: [
        { category: 'console', message: 'Ján Novák' },
        { category: 'ui.click', message: 'button.name' },
        { category: 'navigation', data: { from: `/player?token=${TOKEN}`, to: '/tv' } },
        { category: 'fetch', data: { url: `/api/x?token=${TOKEN}`, method: 'POST', body: 'secret' } },
      ],
    } as unknown as ErrorEvent;

    const out = scrubEvent(event);
    const json = JSON.stringify(out);
    expect(json).not.toContain(TOKEN);
    expect(json).not.toContain('example.test/player');
    expect(json).not.toContain('Novák');
    expect(json).not.toContain('Kováčová');
    expect(json).not.toContain('jan.novak');
    expect(json).not.toContain('421');
    expect(json).not.toContain('secret');
    expect(out.user).toBeUndefined();
    expect(out.extra).toBeUndefined();
    expect(out.request).toEqual({ url: '/register/confirmation/[redacted]', method: 'POST' });
    expect(out.breadcrumbs).toHaveLength(2);
  });

  it('PLT-006 AC2: breadcrumbs drop console and click text and scrub URLs', () => {
    expect(scrubBreadcrumb({ category: 'console', message: 'x' } as Breadcrumb)).toBeNull();
    const crumb = scrubBreadcrumb({
      category: 'navigation',
      data: { to: `/player?token=${TOKEN}` },
    });
    expect(crumb?.data).toEqual({ to: '/player' });
  });
});
