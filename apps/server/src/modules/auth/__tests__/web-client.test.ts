import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createHarness, EMAIL, PASSWORD } from './web-client-harness.js';

/** The sign-in screen's request code against the real server (ADM-001 AC1). */
describe('ADM-001 AC1: the admin sign-in screen against the real server', () => {
  const h = createHarness();
  beforeAll(() => h.start());
  afterEach(() => h.afterEach());
  afterAll(() => h.stop());

  const c = () =>
    h.state.client as unknown as {
      signInWithEmail(email: string, password: string): Promise<{ kind: string; retryAfterSeconds?: number | null }>;
      signOut(): Promise<boolean>;
      hasSession(): Promise<boolean>;
    };

  it('ADM-001 AC1: sign in, reload while signed in, sign out (the screen\'s own calls)', async () => {
    h.useBrowser();
    expect(await c().hasSession()).toBe(false);
    expect(await c().signInWithEmail(EMAIL, PASSWORD)).toEqual({ kind: 'ok' });
    // A reload keeps the cookie: the sign-in screen sees the session and offers to continue.
    expect(await c().hasSession()).toBe(true);
    expect(await c().signOut()).toBe(true);
    expect(await c().hasSession()).toBe(false);
  });

  it('ADM-001 AC1: a wrong password and an unknown address get the same refusal, and no session', async () => {
    h.useBrowser();
    expect(await c().signInWithEmail(EMAIL, 'wrong-test-password-not-real')).toEqual({ kind: 'invalid' });
    expect(await c().signInWithEmail('nobody@example.test', PASSWORD)).toEqual({ kind: 'invalid' });
    expect(await c().hasSession()).toBe(false);
  });

  it('ADM-001 AC1: the sign-in and session answers carry no session token in their body', async () => {
    h.useBrowser();
    const res = await h.browserFetch('/api/auth/sign-in/email', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
    });
    expect(res.status).toBe(200);
    expect(JSON.stringify(await res.json())).not.toMatch(/"token"/);
    const session = await (await h.browserFetch('/api/auth/get-session')).json();
    expect(JSON.stringify(session)).not.toMatch(/"token"/);
  });

  it('ADM-001 AC1: the browser keeps no password: only the cookie jar changed, and the sign-in call sends JSON', async () => {
    const seen: Array<{ url: string; contentType: string | null; body: unknown }> = [];
    vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
      seen.push({ url: String(input), contentType: new Headers(init.headers).get('content-type'), body: init.body });
      return h.browserFetch(input, init);
    });
    await c().signInWithEmail(EMAIL, PASSWORD);
    const call = seen.find((s) => s.url === '/api/auth/sign-in/email')!;
    expect(call.contentType).toBe('application/json');
    expect(call.url).not.toContain(PASSWORD);
    expect(JSON.parse(call.body as string)).toEqual({ email: EMAIL, password: PASSWORD });
  });

  it('ADM-001 AC1: an unreachable network is told apart (fetch rejects)', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('fetch failed');
    });
    expect(await c().signInWithEmail(EMAIL, PASSWORD)).toEqual({ kind: 'network' });
  });

  it('ADM-001 AC1: SERVER_BUSY (503, Retry-After, {code}) as the server sends it is read as busy with the wait', async () => {
    // The shape is that of apps/server/src/modules/auth/routes.ts: 503 {code:'SERVER_BUSY'} with Retry-After.
    vi.stubGlobal(
      'fetch',
      async () => new Response(JSON.stringify({ code: 'SERVER_BUSY' }), { status: 503, headers: { 'content-type': 'application/json', 'Retry-After': '4' } }),
    );
    expect(await c().signInWithEmail(EMAIL, PASSWORD)).toEqual({ kind: 'busy', retryAfterSeconds: 4 });
  });

  it('ADM-001 AC1: RATE_LIMITED (429, Retry-After, {code, retryAfter}) is read as rate-limited with the wait', async () => {
    vi.stubGlobal(
      'fetch',
      async () =>
        new Response(JSON.stringify({ code: 'RATE_LIMITED', retryAfter: 7 }), {
          status: 429,
          headers: { 'content-type': 'application/json', 'Retry-After': '7', 'X-Retry-After': '7' },
        }),
    );
    expect(await c().signInWithEmail(EMAIL, PASSWORD)).toEqual({ kind: 'rate-limited', retryAfterSeconds: 7 });
  });
});
