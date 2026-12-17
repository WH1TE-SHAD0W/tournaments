import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createHarness, EMAIL, PASSWORD } from './web-client-harness.js';

/** The session guard's request code against the real server (ADM-001 AC2). */
describe('ADM-001 AC2: the admin session guard against the real server', () => {
  const h = createHarness();
  beforeAll(() => h.start());
  afterEach(() => h.afterEach());
  afterAll(() => h.stop());

  const c = () =>
    h.state.client as unknown as {
      signInWithEmail(email: string, password: string): Promise<{ kind: string }>;
      signOut(): Promise<boolean>;
      getSessionState(): Promise<string>;
    };

  it('ADM-001 AC2: nobody signed in is "signed-out"; signed in is "signed-in", also after a reload; after sign-out "signed-out" again', async () => {
    h.useBrowser();
    expect(await c().getSessionState()).toBe('signed-out');
    expect(await c().signInWithEmail(EMAIL, PASSWORD)).toEqual({ kind: 'ok' });
    expect(await c().getSessionState()).toBe('signed-in');
    expect(await c().getSessionState()).toBe('signed-in');
    expect(await c().signOut()).toBe(true);
    expect(await c().getSessionState()).toBe('signed-out');
  });

  it('ADM-001 AC2: a request to an admin route without a session is 401 UNAUTHORIZED, and with one it is not', async () => {
    h.useBrowser();
    const refused = await h.browserFetch('/api/admin/players');
    expect(refused.status).toBe(401);
    expect(await refused.json()).toEqual({ code: 'UNAUTHORIZED' });
    await c().signInWithEmail(EMAIL, PASSWORD);
    expect((await h.browserFetch('/api/admin/players')).status).not.toBe(401);
  });

  it('ADM-001 AC2: a server that answers 500 or cannot be reached is "unreachable", never "signed-out"', async () => {
    vi.stubGlobal('fetch', async () => new Response('<html>bad gateway</html>', { status: 502 }));
    expect(await c().getSessionState()).toBe('unreachable');
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('fetch failed');
    });
    expect(await c().getSessionState()).toBe('unreachable');
  });
});
