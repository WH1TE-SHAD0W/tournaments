import { expect as baseExpect, test, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

const EMAIL = 'sprava@example.test';
const PASSWORD = 'test-password-not-real';

/** Fakes the server's Better Auth answers; the screen never reaches a real server. */
async function fakeAuth(
  page: Page,
  opts: { session?: boolean; signIn?: { status: number; body?: object; headers?: Record<string, string> } },
) {
  // The session cookie exists only after a 2xx sign-in, as on the real server.
  let signedIn = false;
  await page.route('**/api/auth/get-session', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(opts.session || signedIn ? { session: { id: 's' }, user: { id: 'u' } } : null),
    }),
  );
  await page.route('**/api/auth/sign-in/email', (route) => {
    const r = opts.signIn ?? { status: 200, body: {} };
    if (r.status < 300) signedIn = true;
    return route.fulfill({
      status: r.status,
      contentType: 'application/json',
      headers: r.headers,
      body: JSON.stringify(r.body ?? {}),
    });
  });
  await page.route('**/api/auth/sign-out', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"success":true}' }),
  );
}

function luminance(rgb: string): number {
  const [r, g, b] = (rgb.match(/[\d.]+/g) ?? []).slice(0, 3).map((v) => {
    const c = Number(v) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

async function submit(page: Page) {
  await page.getByLabel('E-MAIL').fill(EMAIL);
  await page.getByLabel('HESLO').fill(PASSWORD);
  await page.getByRole('button', { name: 'Prihlásiť sa' }).click();
}

test('ADM-001 AC1: signs in by keyboard and lands on the admin page', async ({ page }) => {
  await fakeAuth(page, {});
  await page.goto('/admin/sign-in');
  await page.getByLabel('E-MAIL').focus();
  await page.keyboard.type(EMAIL);
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('HESLO')).toBeFocused();
  await page.keyboard.type(PASSWORD);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/admin\/setup$/);
  expect(page.url()).not.toContain(PASSWORD);
});

test('ADM-001 AC1: a wrong password is announced in text and nothing is stored', async ({ page }) => {
  await fakeAuth(page, { signIn: { status: 401, body: { code: 'INVALID_EMAIL_OR_PASSWORD' } } });
  await page.goto('/admin/sign-in');
  await submit(page);
  await expect(page.getByRole('alert')).toHaveText('E-mail alebo heslo nesúhlasí.');
  await expect(page).toHaveURL(/\/admin\/sign-in$/);
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  expect(stored).not.toContain(PASSWORD);
});

test('ADM-001 AC1: too many attempts shows the waiting time', async ({ page }) => {
  await fakeAuth(page, { signIn: { status: 429, headers: { 'X-Retry-After': '300' } } });
  await page.goto('/admin/sign-in');
  await submit(page);
  await expect(page.getByRole('alert')).toHaveText('Príliš veľa pokusov. Skúste to znova o 5 minút.');
});

test('ADM-001 AC1: an unverified email and a lost connection have their own messages', async ({ page }) => {
  await fakeAuth(page, { signIn: { status: 403, body: { code: 'EMAIL_NOT_VERIFIED' } } });
  await page.goto('/admin/sign-in');
  await submit(page);
  await expect(page.getByRole('alert')).toContainText('E-mail ešte nie je overený');
  await page.unroute('**/api/auth/sign-in/email');
  await page.route('**/api/auth/sign-in/email', (route) => route.abort('connectionrefused'));
  await submit(page);
  await expect(page.getByRole('alert')).toContainText('Nie je spojenie so serverom');
});

test('ADM-001 AC1: an already signed-in admin is offered to continue or sign out', async ({ page }) => {
  await fakeAuth(page, { session: true });
  await page.goto('/admin/sign-in');
  await expect(page.getByRole('heading', { name: 'Už ste prihlásený' })).toBeVisible();
  await page.getByRole('button', { name: 'Odhlásiť sa' }).click();
  await expect(page.getByLabel('E-MAIL')).toBeVisible();
});

test('ADM-001 AC1: targets are 44 px and text reaches 4.5:1 contrast in both themes', async ({ page }) => {
  await fakeAuth(page, { signIn: { status: 401, body: { code: 'INVALID_EMAIL_OR_PASSWORD' } } });
  await page.goto('/admin/sign-in');
  await submit(page);
  await expect(page.getByRole('alert')).toBeVisible();
  for (const theme of ['dark', 'light']) {
    await page.evaluate((t) => {
      document.documentElement.classList.remove('light', 'dark');
      document.documentElement.classList.add(t);
    }, theme);
    for (const [name, locator] of [
      ['button', page.getByRole('button', { name: 'Prihlásiť sa' })],
      ['error', page.getByRole('alert')],
      ['label', page.getByText('E-MAIL', { exact: true })],
    ] as const) {
      const colours = await locator.evaluate((el) => {
        let bg = 'rgba(0, 0, 0, 0)';
        for (let n: Element | null = el; n; n = n.parentElement) {
          const s = getComputedStyle(n);
          if (s.backgroundColor !== 'rgba(0, 0, 0, 0)') {
            bg = s.backgroundColor;
            break;
          }
        }
        if (getComputedStyle(el).backgroundImage.includes('gradient')) bg = 'rgb(255, 106, 19)';
        return { fg: getComputedStyle(el).color, bg };
      });
      expect(contrast(colours.fg, colours.bg), `${name} in ${theme}`).toBeGreaterThanOrEqual(4.5);
    }
  }
  for (const box of await Promise.all([
    page.getByLabel('E-MAIL').boundingBox(),
    page.getByLabel('HESLO').boundingBox(),
    page.getByRole('button', { name: 'Prihlásiť sa' }).boundingBox(),
  ])) {
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
});
