import { randomBytes } from 'node:crypto';
import { expect as baseExpect, test, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

// #1032: the organiser sign-up, the pending and not-approved screens and the platform admin's approvals (ADM-009, ADM-010).
// The server's answers are faked here in the shapes of apps/server/src/modules/auth/routes.ts and accounts-routes.ts;
// the real routes are tested in apps/server (organiser-signup.test.ts). Synthetic names (docs/05-slovak.md) only.

/** A password made for this run only, never a literal. */
const PASSWORD = randomBytes(12).toString('hex');

const json = (body: unknown, status = 200, headers?: Record<string, string>) => ({
  status,
  contentType: 'application/json',
  headers,
  body: JSON.stringify(body),
});

interface Account {
  id: string;
  email: string;
  name: string;
  createdAt: string;
}

/** The session the console sees; `null` means signed out. */
async function fakeSession(page: Page, user: Record<string, string> | null) {
  await page.route('**/api/auth/get-session', (route) => route.fulfill(json(user ? { session: { id: 's' }, user: { id: 'u', ...user } } : null)));
  await page.route('**/api/auth/sign-out', (route) => route.fulfill(json({ success: true })));
  await page.route('**/api/public/tournament', (route) => route.fulfill(json({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] })));
}

/** The pending list and the decisions; a decided account leaves the list. Returns the decisions sent. */
async function fakeAccounts(page: Page, start: Account[], listStatus = 200) {
  let pending = [...start];
  const decisions: Array<{ id: string; decision: string; requestId: string | null }> = [];
  await page.route('**/api/admin/accounts/pending', (route) =>
    route.fulfill(listStatus === 200 ? json({ accounts: pending }) : json({ code: 'FORBIDDEN' }, listStatus)),
  );
  await page.route(/\/api\/admin\/accounts\/[^/]+\/(approve|reject)$/, (route) => {
    const [, id, decision] = /\/accounts\/([^/]+)\/(approve|reject)$/.exec(route.request().url()) ?? [];
    decisions.push({ id, decision, requestId: route.request().headers()['x-request-id'] ?? null });
    pending = pending.filter((a) => a.id !== id);
    return route.fulfill(json({ id, approvalStatus: decision === 'approve' ? 'approved' : 'rejected' }));
  });
  return decisions;
}

async function fillSignUp(page: Page) {
  await page.getByLabel('MENO').fill('Mária Kováčová');
  await page.getByLabel('E-MAIL').fill('maria@example.test');
  await page.getByLabel('HESLO', { exact: true }).fill(PASSWORD);
  await page.getByLabel('HESLO ZNOVA').fill(PASSWORD);
  await page.getByRole('button', { name: 'Vytvoriť účet' }).click();
}

test('ADM-009 AC1: the sign-up page is reached from the sign-in page and asks to check the email', async ({ page }) => {
  await fakeSession(page, null);
  let sent: Record<string, unknown> | undefined;
  await page.route('**/api/auth/sign-up/email', (route) => {
    sent = route.request().postDataJSON() as Record<string, unknown>;
    return route.fulfill(json({ status: true }));
  });
  await page.goto('/admin/sign-in');
  await page.getByRole('link', { name: 'Nemáte účet? Zaregistrujte sa ako organizátor' }).click();
  await expect(page).toHaveURL(/\/admin\/sign-up$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Registrácia organizátora' })).toBeVisible();
  await fillSignUp(page);
  await expect(page.getByRole('heading', { name: 'Skontrolujte e-mail' })).toBeVisible();
  expect(sent).toEqual({ name: 'Mária Kováčová', email: 'maria@example.test', password: PASSWORD, callbackURL: '/admin/email-verified' });
  expect(page.url()).not.toContain(PASSWORD);
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  expect(stored).not.toContain(PASSWORD);
});

test('ADM-009 AC1: the verification link ends on a page that says the email is verified, or that the link is bad', async ({ page }) => {
  await fakeSession(page, null);
  await page.goto('/admin/email-verified');
  await expect(page.getByRole('heading', { name: 'E-mail je overený' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Prihlásiť sa/ })).toHaveAttribute('href', '/admin/sign-in');
  await page.goto('/admin/email-verified?error=INVALID_TOKEN');
  await expect(page.getByRole('heading', { name: 'Odkaz nie je platný' })).toBeVisible();
});

test('ADM-009 AC3: over the sign-up limit the page says to try again later', async ({ page }) => {
  await fakeSession(page, null);
  await page.route('**/api/auth/sign-up/email', (route) => route.fulfill(json({ code: 'RATE_LIMITED', retryAfter: 1800 }, 429, { 'Retry-After': '1800' })));
  await page.goto('/admin/sign-up');
  await fillSignUp(page);
  await expect(page.getByRole('alert')).toHaveText('Príliš veľa pokusov. Skúste to znova o 30 minút.');
  await expect(page.getByRole('heading', { name: 'Skontrolujte e-mail' })).toHaveCount(0);
});

test('ADM-009 AC5: an email that already has an account gets the same page as a new one', async ({ page }) => {
  await fakeSession(page, null);
  // The server answers the same `{status: true}` for both (ADM-009 item 5); the page must not tell them apart.
  await page.route('**/api/auth/sign-up/email', (route) => route.fulfill(json({ status: true })));
  await page.goto('/admin/sign-up');
  await fillSignUp(page);
  await expect(page.getByRole('status')).toHaveText(/Ak sa účet dá vytvoriť, pošleme vám odkaz na overenie e-mailu/);
});

test('ADM-009 AC2: a pending account that signs in sees that it waits for approval, not the console', async ({ page }) => {
  await fakeSession(page, { email: 'maria@example.test', role: 'organiser', approvalStatus: 'pending' });
  await page.goto('/admin/t/t1/setup');
  await expect(page.getByRole('heading', { level: 1, name: 'Účet čaká na schválenie' })).toBeVisible();
  await expect(page.getByText('Váš účet čaká na schválenie správcom platformy. Turnaj zatiaľ nemôžete vytvoriť.')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Časti správy turnaja' })).toHaveCount(0);
  await expect(page).toHaveURL(/\/admin\/t\/t1\/setup$/);
});

test('ADM-009 AC7: a rejected account sees "account not approved"', async ({ page }) => {
  await fakeSession(page, { email: 'maria@example.test', role: 'organiser', approvalStatus: 'rejected' });
  await page.goto('/admin/t/t1/setup');
  await expect(page.getByRole('heading', { level: 1, name: 'Účet nebol schválený' })).toBeVisible();
  await expect(page.getByText('Váš účet nebol schválený. Turnaj nemôžete vytvoriť.')).toBeVisible();
  await page.getByRole('button', { name: 'Odhlásiť sa' }).click();
  await expect(page).toHaveURL(/\/admin\/sign-in$/);
});

test('ADM-010 AC2: a platform admin approves a waiting account after a confirmation', async ({ page }) => {
  await fakeSession(page, { email: 'sprava@example.test', role: 'platform_admin', approvalStatus: 'approved' });
  const decisions = await fakeAccounts(page, [
    { id: 'acc-1', email: 'maria@example.test', name: 'Mária Kováčová', createdAt: '2026-12-18T08:15:00.000Z' },
    { id: 'acc-2', email: 'jozef@example.test', name: 'Jozef Horváth', createdAt: '2026-12-18T09:40:00.000Z' },
  ]);
  await page.goto('/admin');
  await page.getByRole('navigation', { name: 'Časti správy turnaja' }).getByRole('link', { name: 'Účty' }).first().click();
  await expect(page).toHaveURL(/\/admin\/accounts$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Schvaľovanie účtov' })).toBeVisible();
  const rows = page.getByRole('list', { name: 'Účty čakajúce na schválenie' }).getByRole('listitem');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('Mária Kováčová');
  await expect(rows.first()).toContainText('maria@example.test');

  await page.getByRole('button', { name: 'Schváliť účet maria@example.test' }).click();
  const dialog = page.getByRole('dialog', { name: 'Schváliť účet?' });
  await expect(dialog).toBeVisible();
  expect(decisions).toHaveLength(0);
  await dialog.getByRole('button', { name: 'Schváliť' }).click();
  await expect(page.getByText('Účet maria@example.test je schválený.')).toBeVisible();
  await expect(rows).toHaveCount(1);
  expect(decisions).toEqual([{ id: 'acc-1', decision: 'approve', requestId: expect.any(String) }]);

  await page.getByRole('button', { name: 'Zamietnuť účet jozef@example.test' }).click();
  await page.getByRole('dialog', { name: 'Zamietnuť účet?' }).getByRole('button', { name: 'Zamietnuť' }).click();
  await expect(page.getByText('Účet jozef@example.test je zamietnutý.')).toBeVisible();
  await expect(page.getByText('Žiadne účty nečakajú')).toBeVisible();
  expect(decisions.map((d) => d.decision)).toEqual(['approve', 'reject']);
});

test('ADM-010 AC3: an organiser has no approvals section and is refused at its address', async ({ page }) => {
  await fakeSession(page, { email: 'jozef@example.test', role: 'organiser', approvalStatus: 'approved' });
  await fakeAccounts(page, [], 403);
  await page.goto('/admin/accounts');
  await expect(page.getByText('Tento zoznam je len pre správcov platformy.')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Časti správy turnaja' }).getByRole('link', { name: 'Účty' })).toHaveCount(0);
});
