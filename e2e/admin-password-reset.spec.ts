import { expect as baseExpect, test, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

/*
 * Fakes use the shapes read from better-auth 1.7.30 (apps/server/node_modules/better-auth/dist):
 * - api/routes/password.mjs: POST /request-password-reset answers 200 {status:true,message} for any address;
 *   the emailed link goes to GET /reset-password/:token, which redirects to redirectTo?token=... or ?error=INVALID_TOKEN;
 *   POST /reset-password {newPassword, token} answers 200 {status:true} or 400 {code:'INVALID_TOKEN'|'PASSWORD_TOO_SHORT'|...}.
 * - api/rate-limiter/index.mjs: 429 {message} with header X-Retry-After (seconds).
 */
const EMAIL = 'sprava@example.test';
const TOKEN = 'test-token-not-real';
const NEW_PASSWORD = 'new-test-password-not-real';

async function fakeSession(page: Page) {
  await page.route('**/api/auth/get-session', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }),
  );
}

test('ADM-001 AC1: the reset request answers with the neutral text and sends the landing path', async ({ page }) => {
  await fakeSession(page);
  let body: unknown;
  await page.route('**/api/auth/request-password-reset', (route) => {
    body = route.request().postDataJSON();
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: true, message: 'If this email exists in our system, check your email for the reset link' }) });
  });
  await page.goto('/admin/forgot-password');
  await page.getByLabel('E-MAIL').fill(EMAIL);
  await page.getByRole('button', { name: 'Poslať odkaz' }).click();
  await expect(page.getByRole('status')).toContainText('Ak e-mail patrí k účtu');
  expect(body).toEqual({ email: EMAIL, redirectTo: '/admin/reset-password' });
});

test('ADM-001 AC1: the request answer shows the waiting time when the server limits it', async ({ page }) => {
  await page.route('**/api/auth/request-password-reset', (route) =>
    route.fulfill({ status: 429, contentType: 'application/json', headers: { 'X-Retry-After': '60' }, body: '{"message":"Too many requests. Please try again later."}' }),
  );
  await page.goto('/admin/forgot-password');
  await page.getByLabel('E-MAIL').fill(EMAIL);
  await page.getByRole('button', { name: 'Poslať odkaz' }).click();
  await expect(page.getByRole('alert')).toHaveText('Príliš veľa pokusov. Skúste to znova o 1 minútu.');
});

test('ADM-001 AC1: the token leaves the address and history, the new password is set, sign-in shows a message', async ({ page }) => {
  await fakeSession(page);
  let body: unknown;
  await page.route('**/api/auth/reset-password', (route) => {
    body = route.request().postDataJSON();
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{"status":true}' });
  });
  await page.goto(`/admin/reset-password?token=${TOKEN}`);
  await expect(page.getByLabel('NOVÉ HESLO', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/admin\/reset-password$/);
  expect(page.url()).not.toContain(TOKEN);
  await page.getByLabel('NOVÉ HESLO', { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel('NOVÉ HESLO ZNOVA').fill(NEW_PASSWORD);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/admin\/sign-in\?reset=true$/);
  await expect(page.getByRole('status')).toContainText('Heslo je zmenené');
  expect(body).toEqual({ newPassword: NEW_PASSWORD, token: TOKEN });
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  expect(stored).not.toContain(TOKEN);
  expect(stored).not.toContain(NEW_PASSWORD);
  // Going back must not bring the token back: the entry was replaced by the bare path.
  await page.goBack();
  await expect(page).toHaveURL(/\/admin\/reset-password$/);
  await page.goBack();
  expect(page.url()).not.toContain(TOKEN);
});

test('ADM-001 AC1: an expired link shows the bad-link state and the address is cleaned', async ({ page }) => {
  await page.goto('/admin/reset-password?error=INVALID_TOKEN');
  await expect(page.getByRole('heading', { name: 'Odkaz nie je platný' })).toBeVisible();
  await expect(page).toHaveURL(/\/admin\/reset-password$/);
  await page.getByRole('link', { name: 'Poslať nový odkaz' }).click();
  await expect(page).toHaveURL(/\/admin\/forgot-password$/);
});

test('ADM-001 AC1: a missing token shows the bad-link state', async ({ page }) => {
  await page.goto('/admin/reset-password');
  await expect(page.getByRole('heading', { name: 'Odkaz nie je platný' })).toBeVisible();
});

test('ADM-001 AC1: a used token refused by the server shows the bad-link state', async ({ page }) => {
  await page.route('**/api/auth/reset-password', (route) =>
    route.fulfill({ status: 400, contentType: 'application/json', body: '{"code":"INVALID_TOKEN","message":"Invalid token"}' }),
  );
  await page.goto(`/admin/reset-password?token=${TOKEN}`);
  await page.getByLabel('NOVÉ HESLO', { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel('NOVÉ HESLO ZNOVA').fill(NEW_PASSWORD);
  await page.getByRole('button', { name: 'Nastaviť heslo' }).click();
  await expect(page.getByRole('heading', { name: 'Odkaz nie je platný' })).toBeVisible();
});

test('ADM-001 AC1: mismatching passwords are announced in text; targets are 44 px', async ({ page }) => {
  await page.goto(`/admin/reset-password?token=${TOKEN}`);
  await page.getByLabel('NOVÉ HESLO', { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel('NOVÉ HESLO ZNOVA').fill('other-test-password-not-real');
  await page.getByRole('button', { name: 'Nastaviť heslo' }).click();
  await expect(page.getByRole('alert')).toHaveText('Heslá sa nezhodujú.');
  for (const box of await Promise.all([
    page.getByLabel('NOVÉ HESLO', { exact: true }).boundingBox(),
    page.getByLabel('NOVÉ HESLO ZNOVA').boundingBox(),
    page.getByRole('button', { name: 'Nastaviť heslo' }).boundingBox(),
  ])) {
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
});

test('ADM-001 AC1: the back link is 44 px', async ({ page }) => {
  await page.goto('/admin/forgot-password');
  const back = await page.getByRole('link', { name: 'Späť na prihlásenie' }).boundingBox();
  expect(back!.height).toBeGreaterThanOrEqual(44);
});

test('ADM-001 AC1: an expired verification link asks for a new one; a good link says verified', async ({ page }) => {
  let body: unknown;
  await page.route('**/api/auth/send-verification-email', (route) => {
    body = route.request().postDataJSON();
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{"status":true}' });
  });
  await page.goto('/admin/verify-email?error=TOKEN_EXPIRED');
  await expect(page.getByRole('heading', { name: 'Odkaz nie je platný' })).toBeVisible();
  await page.getByLabel('E-MAIL').fill(EMAIL);
  await page.getByRole('button', { name: 'Poslať odkaz' }).click();
  await expect(page.getByRole('status')).toContainText('nový odkaz na overenie');
  expect(body).toEqual({ email: EMAIL, callbackURL: '/admin/verify-email?verified=true' });
});

test('ADM-001 AC1: the verification landing says verified only with our marker, and never without it', async ({ page }) => {
  await page.goto('/admin/verify-email');
  await expect(page.getByRole('heading', { name: 'E-mail je overený' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Poslať odkaz' })).toBeVisible();
  await page.goto('/admin/verify-email?verified=true');
  await expect(page.getByRole('heading', { name: 'E-mail je overený' })).toBeVisible();
  await page.getByRole('link', { name: /Prihlásiť sa/ }).click();
  await expect(page).toHaveURL(/\/admin\/sign-in$/);
});

test('ADM-001 AC1: the sign-in screen links to the reset request', async ({ page }) => {
  await fakeSession(page);
  await page.goto('/admin/sign-in');
  await page.getByRole('link', { name: 'Zabudli ste heslo?' }).click();
  await expect(page).toHaveURL(/\/admin\/forgot-password$/);
  await expect(page.getByRole('button', { name: 'Poslať odkaz' })).toBeVisible();
});
