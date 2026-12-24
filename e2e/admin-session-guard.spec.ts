import { expect as baseExpect, test, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

// Server answers are faked with the shapes of better-auth 1.7.30 (dist/api/routes/session.mjs, sign-in.mjs):
// get-session answers 200 {session, user} or 200 null; the cookie exists only after a 2xx sign-in.
const SESSION = JSON.stringify({ session: { id: 's' }, user: { id: 'u' } });

type Fake = { signedIn: boolean; down: boolean; delayMs: number };

async function fakeServer(page: Page, initial: Partial<Fake> = {}): Promise<Fake> {
  const state: Fake = { signedIn: false, down: false, delayMs: 0, ...initial };
  await page.route('**/api/auth/get-session', async (route) => {
    if (state.delayMs) await new Promise((r) => setTimeout(r, state.delayMs));
    if (state.down) return route.fulfill({ status: 502, contentType: 'text/html', body: '<html>bad gateway</html>' });
    return route.fulfill({ status: 200, contentType: 'application/json', body: state.signedIn ? SESSION : 'null' });
  });
  await page.route('**/api/auth/sign-in/email', (route) => {
    state.signedIn = true;
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{"user":{"id":"u"}}' });
  });
  return state;
}

async function signIn(page: Page) {
  await page.getByLabel('E-MAIL').fill('sprava@example.test');
  await page.getByLabel('HESLO').fill('test-password-not-real');
  await page.getByRole('button', { name: 'Prihlásiť sa' }).click();
}

test('ADM-001 AC2: a signed-out visitor is sent to sign-in and back to the page asked for', async ({ page }) => {
  await fakeServer(page);
  await page.goto('/admin/t/t1/audit');
  await expect(page).toHaveURL(/\/admin\/sign-in\?next=/);
  await expect(page.getByLabel('E-MAIL')).toBeVisible();
  await signIn(page);
  await expect(page).toHaveURL(/\/admin\/t\/t1\/audit$/);
  await expect(page.getByRole('heading', { name: 'Záznam zmien' })).toBeVisible();
});

test('ADM-001 AC2: a return address on another site is ignored', async ({ page }) => {
  await fakeServer(page);
  await page.goto('/admin/sign-in?next=https://evil.example/admin');
  await signIn(page);
  await expect(page).toHaveURL(/127\.0\.0\.1:4173\/admin$/);
});

test('ADM-001 AC2: no admin content shows while the session is being checked', async ({ page }) => {
  await fakeServer(page, { signedIn: true, delayMs: 1500 });
  await page.goto('/admin');
  await expect(page.getByText('Overuje sa prihlásenie...')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Turnaje' })).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'Turnaje' })).toBeVisible();
});

test('ADM-001 AC2: an unreachable server shows its own state, then recovers on retry', async ({ page }) => {
  const server = await fakeServer(page, { signedIn: true, down: true });
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Server neodpovedá' })).toBeVisible();
  await expect(page.getByLabel('E-MAIL')).toHaveCount(0);
  expect(page.url()).toMatch(/\/admin$/);
  server.down = false;
  await page.getByRole('button', { name: 'Skúsiť znova' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Turnaje' })).toBeVisible();
});

test('ADM-001 AC2: a session that ends while the screen is open sends the visitor to sign-in with a message', async ({ page }) => {
  const server = await fakeServer(page, { signedIn: true });
  await page.goto('/admin');
  await expect(page.getByRole('heading', { level: 1, name: 'Turnaje' })).toBeVisible();
  server.signedIn = false;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true })));
  // No page is kept (ADM-011 item 9), and the message says why they are here.
  await expect(page).toHaveURL(/\/admin\/sign-in\?ended=true$/);
  await expect(page.getByRole('status')).toContainText('Vaše prihlásenie vypršalo');
});

test('ADM-011 AC1 AC9: a fresh sign-in opens the tournament list', async ({ page }) => {
  await fakeServer(page);
  await page.goto('/admin/sign-in');
  await signIn(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Turnaje' })).toBeVisible();
  await expect(page).toHaveURL(/\/admin$/);
});

test('ADM-011 AC9: sign-in after a session ended on a setup page opens the tournament list', async ({ page }) => {
  const server = await fakeServer(page, { signedIn: true });
  await page.goto('/admin/t/t1/setup');
  await expect(page.getByRole('navigation').first()).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Overuje' })).toHaveCount(0);
  server.signedIn = false;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true })));
  await expect(page.getByRole('status')).toContainText('Vaše prihlásenie vypršalo');
  await expect(page).toHaveURL(/\/admin\/sign-in\?ended=true$/);
  await signIn(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Turnaje' })).toBeVisible();
  await expect(page).toHaveURL(/\/admin$/);
});

test('PLT-014 AC2: a signed-out /admin signs in to the tournament list, also with one active tournament', async ({ page }) => {
  await fakeServer(page);
  await page.route('**/api/public/tournaments', (route) =>
    route.fulfill({ json: { tournaments: [{ id: 't1', name: 'Vianočný turnaj', venue: 'Bratislava', date: '2026-12-29' }] } }),
  );
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/sign-in\?next=%2Fadmin$/);
  await signIn(page);
  await expect(page.getByRole('heading', { level: 1, name: 'Turnaje' })).toBeVisible();
  await expect(page).toHaveURL(/\/admin$/);
});
