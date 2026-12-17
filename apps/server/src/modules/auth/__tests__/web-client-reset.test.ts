import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, EMAIL, EMAIL_TWO, NEW_PASSWORD, ORIGIN, PASSWORD, PASSWORD_TWO } from './web-client-harness.js';

/** The password reset and verification screens' request code against the real server (ADM-001 AC1). */
describe('ADM-001 AC1: the admin password reset screens against the real server', () => {
  const h = createHarness();
  beforeAll(() => h.start());
  afterEach(() => h.afterEach());
  afterAll(() => h.stop());

  const c = () =>
    h.state.client as unknown as {
      signInWithEmail(email: string, password: string): Promise<{ kind: string }>;
      hasSession(): Promise<boolean>;
      requestPasswordReset(email: string): Promise<{ kind: string }>;
      resetPassword(token: string, newPassword: string): Promise<{ kind: string }>;
      requestVerificationEmail(email: string): Promise<{ kind: string }>;
      MIN_PASSWORD_LENGTH: number;
    };

  /** What the browser does with the emailed link: the server redirects to our page with ?token=... */
  async function tokenFromMail(email: string): Promise<string> {
    const link = h.state.resetUrls.get(email);
    expect(link).toBeTruthy();
    const landing = await h.app.request(link!.replace(/^https?:\/\/[^/]+/, ORIGIN), { headers: { origin: ORIGIN } });
    expect(landing.status).toBe(302);
    const location = new URL(landing.headers.get('location')!, ORIGIN);
    expect(location.pathname).toBe('/admin/reset-password');
    const token = location.searchParams.get('token');
    expect(token).toBeTruthy();
    return token!;
  }

  it('ADM-001 AC1: a known and an unknown address get the same answer to a reset request, in status and body', async () => {
    h.useBrowser();
    expect(await c().requestPasswordReset(EMAIL)).toEqual({ kind: 'sent' });
    expect(await c().requestPasswordReset('nobody@example.test')).toEqual({ kind: 'sent' });
    const ask = (email: string) =>
      h
        .browserFetch('/api/auth/request-password-reset', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email, redirectTo: '/admin/reset-password' }),
        })
        .then(async (r) => ({ status: r.status, body: await r.text() }));
    expect(await ask(EMAIL_TWO)).toEqual(await ask('unknown.person@example.test'));
    expect(h.state.resetUrls.has('nobody@example.test')).toBe(false);
  });

  it('ADM-001 AC1: a reset with the real emailed link works once, then the new password signs in and the old one does not', async () => {
    h.useBrowser();
    expect(await c().requestPasswordReset(EMAIL_TWO)).toEqual({ kind: 'sent' });
    const token = await tokenFromMail(EMAIL_TWO);

    expect(c().MIN_PASSWORD_LENGTH).toBe(12);
    expect(await c().resetPassword(token, 'short')).toEqual({ kind: 'too-short' });
    expect(await c().resetPassword(token, NEW_PASSWORD)).toEqual({ kind: 'ok' });
    expect(await c().resetPassword(token, NEW_PASSWORD)).toEqual({ kind: 'invalid-token' });
    expect(await c().resetPassword('not-a-real-token', NEW_PASSWORD)).toEqual({ kind: 'invalid-token' });

    expect(await c().signInWithEmail(EMAIL_TWO, PASSWORD_TWO)).toEqual({ kind: 'invalid' });
    expect(await c().signInWithEmail(EMAIL_TWO, NEW_PASSWORD)).toEqual({ kind: 'ok' });
    expect(await c().hasSession()).toBe(true);
  });

  it('ADM-001 AC1: after a reset the session of another browser is gone', async () => {
    h.useBrowser();
    expect(await c().signInWithEmail(EMAIL, PASSWORD)).toEqual({ kind: 'ok' });
    const otherBrowser = new Map(h.state.jar);
    h.state.jar = new Map();
    expect(await c().requestPasswordReset(EMAIL)).toEqual({ kind: 'sent' });
    expect(await c().resetPassword(await tokenFromMail(EMAIL), NEW_PASSWORD)).toEqual({ kind: 'ok' });
    h.state.jar = otherBrowser;
    expect(await c().hasSession()).toBe(false);
  });

  it('ADM-001 AC1: asking for a verification mail gives the same answer for a known and an unknown address', async () => {
    h.useBrowser();
    expect(await c().requestVerificationEmail('nobody@example.test')).toEqual({ kind: 'sent' });
    expect(await c().requestVerificationEmail(EMAIL_TWO)).toEqual({ kind: 'sent' });
  });
});
