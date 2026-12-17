import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { user } from '../schema.js';
import { createHarness, EMAIL_TWO, ORIGIN, PASSWORD_TWO } from './web-client-harness.js';

/** The emailed verification link, end to end with the screens' own request code (ADM-001 AC1). */
describe('ADM-001 AC1: following the emailed verification link against the real server', () => {
  const h = createHarness();
  beforeAll(() => h.start());
  afterEach(() => h.afterEach());
  afterAll(() => h.stop());

  const c = () =>
    h.state.client as unknown as {
      signInWithEmail(email: string, password: string): Promise<{ kind: string }>;
      requestVerificationEmail(email: string): Promise<{ kind: string }>;
      hasSession(): Promise<boolean>;
    };

  it('ADM-001 AC1: refused sign-in, new link, verify page, sign-in', async () => {
    h.useBrowser();
    await h.db.update(user).set({ emailVerified: false }).where(eq(user.email, EMAIL_TWO));

    // 1. The refusal the sign-in screen turns into the "verify your email" text and a link to the verify page.
    expect(await c().signInWithEmail(EMAIL_TWO, PASSWORD_TWO)).toEqual({ kind: 'not-verified' });
    expect(await c().hasSession()).toBe(false);

    // 2. A new link is asked for on the verify page; the mail carries the link.
    expect(await c().requestVerificationEmail(EMAIL_TWO)).toEqual({ kind: 'sent' });
    const link = h.state.verifyUrls.get(EMAIL_TWO);
    expect(link).toBeTruthy();

    // 3. The browser follows the link: the server verifies and sends the visitor to our verify page with our marker.
    const landing = await h.app.request(link!.replace(/^https?:\/\/[^/]+/, ORIGIN), { headers: { origin: ORIGIN } });
    expect(landing.status).toBe(302);
    const where = new URL(landing.headers.get('location')!, ORIGIN);
    expect(where.pathname).toBe('/admin/verify-email');
    expect(where.searchParams.get('verified')).toBe('true');
    expect(where.searchParams.get('error')).toBeNull();

    // 4. The same link used again still lands on the verified page (the account is already verified; nothing changes).
    const again = await h.app.request(link!.replace(/^https?:\/\/[^/]+/, ORIGIN), { headers: { origin: ORIGIN } });
    expect(again.status).toBe(302);
    expect(new URL(again.headers.get('location')!, ORIGIN).searchParams.get('verified')).toBe('true');

    // 5. Now the sign-in works.
    expect(await c().signInWithEmail(EMAIL_TWO, PASSWORD_TWO)).toEqual({ kind: 'ok' });
    expect(await c().hasSession()).toBe(true);
  });

  it('ADM-001 AC1: a made-up or damaged verification link ends on the verify page with an error, not with "verified"', async () => {
    const bad = await h.app.request(`${ORIGIN}/api/auth/verify-email?token=not-a-real-token&callbackURL=${encodeURIComponent('/admin/verify-email?verified=true')}`, {
      headers: { origin: ORIGIN },
    });
    expect(bad.status).toBe(302);
    const where = new URL(bad.headers.get('location')!, ORIGIN);
    expect(where.pathname).toBe('/admin/verify-email');
    expect(where.searchParams.get('error')).toBeTruthy();
    // Our marker stays in the callback; the page lets an error win over it (VerifyEmail.test: "an error wins over the marker").
  });
});
