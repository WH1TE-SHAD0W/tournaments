import { expect, test, type Page, type Route } from '@playwright/test';

// REG-001 AC3, REG-005 AC1 and AC3: the closed, full and status states.
async function stubPage(page: Page, formState: { open: boolean }) {
  await page.route('**/api/public/t/e2e/tournament', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] }) }),
  );
  await page.route('https://challenges.cloudflare.com/turnstile/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/javascript', body: `window.turnstile = { render: function(_c, o) { o.callback('mock-cf-token'); return 'w1'; }, reset: function() {} };` }),
  );
  await page.route((url) => url.pathname === '/api/public/t/e2e/register', (route) => {
    if (route.request().method() === 'POST') return route.fallback();
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...formState, fields: { phone: false, email: false } }) });
  });
}

async function noOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test('REG-001 AC3: a closed window shows the closed page, with focus on its heading and no form', async ({ page }) => {
  await stubPage(page, { open: false });
  await page.goto('/t/e2e/register');
  const heading = page.getByRole('heading', { name: 'Registrácia je uzavretá' });
  await expect(heading).toBeVisible();
  await expect(heading).toBeFocused();
  await expect(page.locator('form')).toHaveCount(0);
  await noOverflow(page);
});

test('REG-005 AC1: a full registration shows the full page and "try again" returns to the form with the input kept', async ({ page }) => {
  await stubPage(page, { open: true });
  await page.route((url) => url.pathname === '/api/public/t/e2e/register', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ code: 'REGISTRATION_FULL' }) })
      : route.fallback(),
  );
  await page.goto('/t/e2e/register');
  await page.getByLabel('Meno a priezvisko').fill('Jakub Kováč');
  await page.getByLabel('Vek').fill('24');
  await page.getByLabel('Pohlavie').selectOption('Muž');
  await page.getByRole('button', { name: 'Prihlásiť do žrebu' }).click();
  const heading = page.getByRole('heading', { name: 'Registrácia je plná' });
  await expect(heading).toBeFocused();
  await noOverflow(page);
  await page.getByRole('button', { name: 'Skúsiť znova' }).click();
  await expect(page.getByLabel('Meno a priezvisko')).toBeFocused();
  await expect(page.getByLabel('Meno a priezvisko')).toHaveValue('Jakub Kováč');
});

test('REG-003 AC6: the form does not say the player is already in the draw, and says to report on site', async ({ page }) => {
  await stubPage(page, { open: true });
  await page.goto('/t/e2e/register');
  await expect(page.getByText('Tri údaje a prihláška je hotová. Na mieste sa nahlás u organizátora.', { exact: true })).toBeVisible();
  await expect(page.getByText(/v žrebe/i)).toHaveCount(0);
  await noOverflow(page);
});

for (const [status, text] of [['active', 'Prihláška potvrdená'], ['waitlist', 'Na čakacej listine'], ['pending', 'Čaká na schválenie']] as const) {
  test(`REG-005 AC3, REG-003 AC6: the confirmation page says "${text}" for ${status}`, async ({ page }) => {
    await stubPage(page, { open: true });
    await page.route((url) => url.pathname === '/api/public/t/e2e/register', (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ player: { id: 'p1', name: 'Jakub Kováč', status }, personalToken: 'e2e_status_token_1234' }) })
        : route.fallback(),
    );
    await page.goto('/t/e2e/register');
    await page.getByLabel('Meno a priezvisko').fill('Jakub Kováč');
    await page.getByLabel('Vek').fill('24');
    await page.getByLabel('Pohlavie').selectOption('Muž');
    await page.getByRole('button', { name: 'Prihlásiť do žrebu' }).click();
    await expect(page.getByText(text, { exact: true })).toBeVisible();
    // REG-003 AC6: only a confirmed registration is told to check in, on the first screen of the phone.
    const checkIn = page.getByRole('heading', { name: 'Nezabudni sa prihlásiť na mieste' });
    const checkInText = page.getByText('Keď prídeš na turnaj, nahlás sa menom u organizátora. Kto sa nenahlási pred začiatkom svojej kategórie, nebude zaradený do skupiny.', { exact: true });
    if (status === 'active') {
      await expect(checkIn).toBeInViewport({ ratio: 1 });
      await expect(checkInText).toBeInViewport({ ratio: 1 });
      await expect(page.getByText(/v žrebe/i)).toHaveCount(0);
    } else {
      await expect(checkIn).toHaveCount(0);
      await expect(checkInText).toHaveCount(0);
    }
    await expect(page.getByText('REGISTRÁCIA POTVRDENÁ')).toHaveCount(status === 'active' ? 1 : 0);
    await noOverflow(page);
    // REG-003 AC6: after a reload the status is not known, so the page asks for nothing.
    await page.reload();
    await expect(page.getByText('PRIHLÁŠKA ZAZNAMENANÁ').first()).toBeVisible();
    await expect(checkIn).toHaveCount(0);
  });
}

test('REG-002 AC3: #1531 a Turnstile script that cannot load is said, and trying again loads it with the input kept', async ({ page }) => {
  await stubPage(page, { open: true });
  const script = 'https://challenges.cloudflare.com/turnstile/**';
  // The newest route wins: the script is blocked until this one is taken away.
  const block = (route: Route) => route.abort();
  await page.route(script, block);
  await page.goto('/t/e2e/register');
  const message = page.getByText('Registrácia ešte nie je pripravená. Skontrolujte pripojenie a skúste to znova.');
  await expect(message).toBeVisible();
  await expect(page.locator('button[type="submit"]')).toBeDisabled();
  await page.getByLabel(/Meno a priezvisko/).fill('Jakub Kováč');
  await noOverflow(page);
  await page.unroute(script, block);
  await page.getByRole('button', { name: 'Skúsiť znova' }).click();
  await expect(page.locator('button[type="submit"]')).toBeEnabled();
  await expect(message).toBeHidden();
  // The script was really asked for again: only its arrival defines `window.turnstile`.
  await page.waitForFunction(() => 'turnstile' in window);
  await expect(page.getByLabel(/Meno a priezvisko/)).toHaveValue('Jakub Kováč');
});

test('REG-002 AC3: #1576 a Turnstile script that hangs shows a loading text, then the message, and trying again works', async ({ page }) => {
  await stubPage(page, { open: true });
  const script = 'https://challenges.cloudflare.com/turnstile/**';
  // Never answered: the request hangs until the page is closed.
  const hang = () => {};
  await page.route(script, hang);
  // Not the `load` event: the hanging script may hold it back.
  await page.goto('/t/e2e/register', { waitUntil: 'domcontentloaded' });
  const loading = page.getByText('Načítava sa overenie proti robotom…');
  await expect(loading).toBeVisible();
  await page.getByLabel(/Meno a priezvisko/).fill('Jakub Kováč');
  await noOverflow(page);
  const message = page.getByText('Registrácia ešte nie je pripravená. Skontrolujte pripojenie a skúste to znova.');
  await expect(message).toBeVisible({ timeout: 15_000 });
  await expect(loading).toBeHidden();
  await noOverflow(page);
  await page.unroute(script, hang);
  await page.getByRole('button', { name: 'Skúsiť znova' }).click();
  await page.waitForFunction(() => 'turnstile' in window);
  await expect(message).toBeHidden();
  await expect(loading).toBeHidden();
  await expect(page.locator('button[type="submit"]')).toBeEnabled();
  await expect(page.getByLabel(/Meno a priezvisko/)).toHaveValue('Jakub Kováč');
});

test('PLT-006 AC1: #1548 an error while the Turnstile script runs reaches the page with its message, file and stack', async ({ page }) => {
  await stubPage(page, { open: true });
  // Thrown while the script runs. WebKit hides the details of an error thrown later (a timer in the script), also
  // with `crossorigin`; Chromium gives them for both.
  await page.route('https://challenges.cloudflare.com/turnstile/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/javascript',
      // Cloudflare answers with this header.
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: `window.turnstile = { render: function(_c, o) { o.callback('mock-cf-token'); return 'w1'; }, reset: function() {}, remove: function() {} };
throw new Error('synthetic widget fault');`,
    }),
  );
  await page.addInitScript(() => {
    window.addEventListener('error', (event) => {
      // Any other error on the page is not what this test is about.
      if (!event.filename.includes('/turnstile/') && !event.message.startsWith('Script error')) return;
      const stack = (event.error as Error | null)?.stack ?? '';
      document.documentElement.dataset.fault = `${event.message} | ${event.filename} | ${stack ? 'stack' : 'no stack'}`;
    });
  });
  await page.goto('/t/e2e/register');
  await expect(page.locator('html')).toHaveAttribute(
    'data-fault',
    /synthetic widget fault \| https:\/\/challenges\.cloudflare\.com\/turnstile\/v0\/api\.js.* \| stack$/,
  );
  await expect(page.locator('button[type="submit"]')).toBeEnabled();
});
