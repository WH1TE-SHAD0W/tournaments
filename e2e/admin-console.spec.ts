import { expect as baseExpect, test, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

// Better Auth shapes (dist/api/routes/session.mjs, sign-out.mjs): get-session answers {session, user} or null; sign-out answers 200.
async function fakeServer(page: Page, opts: { user?: Record<string, string>; signOutStatus?: number } = {}) {
  let signedIn = true;
  await page.route('**/api/auth/get-session', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: signedIn ? JSON.stringify({ session: { id: 's' }, user: { id: 'u', ...opts.user } }) : 'null',
    }),
  );
  await page.route('**/api/auth/sign-out', (route) => {
    const status = opts.signOutStatus ?? 200;
    if (status < 300) signedIn = false;
    return route.fulfill({ status, contentType: 'application/json', body: status < 300 ? '{"success":true}' : '{"code":"INTERNAL_SERVER_ERROR"}' });
  });
  // The groups board reads the division list; an empty list shows its own empty state (DIV-007).
  await page.route('**/api/admin/divisions', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  // The players list answers with no players, so its screen shows its empty state.
  await page.route('**/api/admin/players**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"players":[]}' }));
  await page.route('**/api/public/tournament', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] }) }),
  );
  // The details form (ADM-002 AC1) reads the tournament behind the session; synthetic values only.
  await page.route('**/api/admin/tournament', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ADMIN_TOURNAMENT) }));
  // The divisions screen (admin-divisions.spec.ts) reads these two; an empty tournament answers them.
  await page.route('**/api/admin/divisions**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
}

const ADMIN_TOURNAMENT = { name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', status: 'Draft', version: 'v1' };

const SECTIONS = [
  ['setup', 'Nastavenie turnaja'],
  ['divisions', 'Vekové kategórie'],
  ['players', 'Hráči'],
  ['groups', 'Náhľad skupín'],
  ['bracket', 'Náhľad pavúka'],
  ['control', 'Živá réžia'],
  ['issues', 'Hlásenia rozhodcov'],
  ['audit', 'Záznam zmien'],
  ['export', 'Export údajov'],
] as const;

test('ADM-001 AC2: /admin opens the first section and every section is its own guarded route', async ({ page }, testInfo) => {
  await fakeServer(page, { user: { name: 'Správca Test' } });
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/setup$/);
  const phone = testInfo.project.name === 'phone-webkit';
  // The sidebar is the desktop frame; the phone gets the scrolling navigation row, as in the prototype.
  await expect(page.locator('.admin-sidebar')).toBeVisible({ visible: !phone });
  await expect(page.locator('.admin-mobile-nav')).toBeVisible({ visible: phone });
  const nav = page.locator(phone ? '.admin-mobile-nav' : '.admin-navigation');
  for (const [id, title] of SECTIONS) {
    await nav.locator(`a[href="/admin/${id}"]`).click();
    await expect(page).toHaveURL(new RegExp(`/admin/${id}$`));
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
    await expect(nav.locator('a[aria-current="page"]')).toHaveCount(1);
    // The players, divisions and groups have their own screens; the other sections still show the placeholder.
    if (id === 'divisions') await expect(page.getByText('Zatiaľ nie sú žiadne kategórie.')).toBeVisible();
    else if (id === 'groups') await expect(page.getByText('Zatiaľ nie sú žiadne kategórie')).toBeVisible();
    else if (id === 'setup') await expect(page.getByLabel('NÁZOV TURNAJA')).toHaveValue('Rally Open');
    else if (id !== 'players') await expect(page.getByText('Táto časť správy sa ešte pripravuje.')).toBeVisible();
  }
});

test('ADM-001 AC2: targets are 44 px and the page does not scroll sideways', async ({ page }, testInfo) => {
  await fakeServer(page);
  await page.goto('/admin/setup');
  const phone = testInfo.project.name === 'phone-webkit';
  const links = page.locator(phone ? '.admin-mobile-nav a' : '.admin-navigation a');
  await expect(links).toHaveCount(9);
  for (const box of await Promise.all([...Array(9).keys()].map((i) => links.nth(i).boundingBox()))) {
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  expect((await page.getByRole('button', { name: 'Odhlásiť sa' }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('ADM-001 AC2: the header shows who is signed in and the tournament, only from the server answers', async ({ page }, testInfo) => {
  await fakeServer(page, { user: { name: 'Správca Test' } });
  await page.goto('/admin/setup');
  if (testInfo.project.name === 'tv-webkit') {
    await expect(page.getByText('Správca Test')).toBeVisible();
    await expect(page.getByText('Rally Open')).toBeVisible();
  }
});

test('ADM-001 AC2: sign-out works and the console is closed afterwards', async ({ page }) => {
  await fakeServer(page);
  await page.goto('/admin/players');
  await page.getByRole('button', { name: 'Odhlásiť sa' }).click();
  await expect(page).toHaveURL(/\/admin\/sign-in$/);
  // Let the sign-in screen settle first, so a late address update of the old page cannot interrupt the next visit.
  await expect(page.getByLabel('E-MAIL')).toBeVisible();
  // The guard redirects while the page loads, which Playwright reports as an interrupted navigation; the URL is what counts.
  await page.goto('/admin/players', { waitUntil: 'commit' }).catch(() => undefined);
  await expect(page).toHaveURL(/\/admin\/sign-in\?/);
});

test('ADM-001 AC2: a failed sign-out stays in the console and says so', async ({ page }) => {
  await fakeServer(page, { signOutStatus: 500 });
  await page.goto('/admin/players');
  await page.getByRole('button', { name: 'Odhlásiť sa' }).click();
  await expect(page.getByRole('alert')).toContainText('Odhlásenie sa nepodarilo');
  await expect(page).toHaveURL(/\/admin\/players$/);
});

test('ADM-002 AC1: the details form loads, saves name, venue and date with the version it showed, and keeps 44 px targets', async ({ page }) => {
  await fakeServer(page);
  let sent: unknown = null;
  await page.route('**/api/admin/tournament', (route) => {
    if (route.request().method() !== 'PATCH') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ADMIN_TOURNAMENT) });
    }
    sent = route.request().postDataJSON();
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ name: 'Jesenný pohár', venue: 'Košice', date: '2027-01-16', status: 'Draft', version: 'v2' }),
    });
  });
  await page.goto('/admin/setup');
  const name = page.getByLabel('NÁZOV TURNAJA');
  const venue = page.getByLabel('MIESTO KONANIA');
  const date = page.getByLabel('DÁTUM ZAČIATKU');
  await expect(name).toHaveValue('Rally Open');
  await expect(page.getByText('Zobrazí sa ako 29. decembra 2026')).toBeVisible();
  for (const field of [name, venue, date, page.getByRole('button', { name: 'Uložiť nastavenie' })]) {
    expect((await field.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await name.fill('Jesenný pohár');
  await venue.fill('Košice');
  await date.fill('2027-01-16');
  await page.getByRole('button', { name: 'Uložiť nastavenie' }).click();
  await expect(page.getByText('Nastavenie turnaja je uložené.')).toBeVisible();
  expect(sent).toEqual({ name: 'Jesenný pohár', venue: 'Košice', date: '2027-01-16', expectedVersion: 'v1' });
});
