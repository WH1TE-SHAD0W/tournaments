import { expect as baseExpect, test, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

// Synthetic players (Slovak sample names, docs/05-slovak.md). The answer carries contact fields on purpose:
// the list must not show them (ADM-003 AC1).
const PLAYERS = [
  { id: 'p1', name: 'Mária Kováčová', age: 34, sex: 'F', phone: '+421 900 000 001', email: 'maria@example.test', personalTokenHash: 'hash-not-real', status: 'active', source: 'qr', divisionId: 'd1' },
  { id: 'p2', name: 'Peter Novák', age: null, sex: null, phone: null, email: null, personalTokenHash: 'hash-not-real', status: 'pending', source: 'admin', divisionId: null },
  { id: 'p3', name: 'Ján Varga', age: 12, sex: 'M', phone: null, email: null, personalTokenHash: 'hash-not-real', status: 'waitlist', source: 'qr', divisionId: 'd2' },
];
const DIVISIONS = [
  { id: 'd1', name: 'Muži 18–35', stage: 'groups' },
  { id: 'd2', name: 'Deti do 18', stage: 'groups' },
];

// Lower case without diacritics: the server's unaccent search compares names this way (I18N-006).
const fold = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Better Auth shapes (dist/api/routes/session.mjs): get-session answers {session, user} or null.
async function fakeServer(page: Page, opts: { players?: typeof PLAYERS; playersStatus?: number } = {}) {
  await page.route('**/api/auth/get-session', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ session: { id: 's' }, user: { id: 'u', name: 'Správca Test' } }) }),
  );
  await page.route('**/api/public/tournament', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: DIVISIONS }) }),
  );
  await page.route('**/api/admin/players**', (route) => {
    if (opts.playersStatus && opts.playersStatus >= 300) {
      return route.fulfill({ status: opts.playersStatus, contentType: 'application/json', body: JSON.stringify({ code: 'INTERNAL_ERROR' }) });
    }
    const url = new URL(route.request().url());
    const q = url.searchParams.get('q');
    const divisionId = url.searchParams.get('divisionId');
    const list = (opts.players ?? PLAYERS).filter(
      (p) => (!divisionId || p.divisionId === divisionId) && (!q || fold(p.name).includes(fold(q))),
    );
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ players: list }) });
  });
}

test('ADM-003 AC1: the list shows name, age, sex, status, source and division, and never the contact fields', async ({ page }) => {
  await fakeServer(page);
  await page.goto('/admin/players');
  const row = page.getByRole('row', { name: /Mária Kováčová/ });
  await expect(row).toBeVisible();
  await expect(row).toContainText('34');
  await expect(row).toContainText('Žena');
  await expect(row).toContainText('Aktívny');
  await expect(row).toContainText('QR kód');
  await expect(row).toContainText('Muži 18–35');
  const body = await page.locator('body').innerText();
  expect(body).not.toContain('+421');
  expect(body).not.toContain('example.test');
  expect(body).not.toContain('hash-not-real');
  expect(body).not.toContain('ID HRÁČA');
});

test('ADM-003 AC1: a missing age or sex shows an empty value, never 0 or null', async ({ page }) => {
  await fakeServer(page);
  await page.goto('/admin/players');
  const row = page.getByRole('row', { name: /Peter Novák/ });
  await expect(row).toBeVisible();
  await expect(row).not.toContainText('null');
  await expect(row.getByRole('cell').nth(1)).not.toHaveText('0');
  await expect(row.getByRole('cell').nth(2)).not.toHaveText('0');
});

test('ADM-003 AC2: a name typed without diacritics finds the player', async ({ page }) => {
  await fakeServer(page);
  await page.goto('/admin/players');
  await expect(page.getByRole('row', { name: /Ján Varga/ })).toBeVisible();
  await page.getByRole('searchbox', { name: 'Hľadať hráča podľa mena' }).fill('kovac');
  await expect(page.getByRole('row', { name: /Mária Kováčová/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /Ján Varga/ })).toHaveCount(0);
  // The typed name stays out of the address bar.
  expect(page.url()).not.toContain('kovac');
  expect(page.url()).not.toContain('search');
});

test('ADM-003 AC2: a search with no hit says that no player matches', async ({ page }) => {
  await fakeServer(page);
  await page.goto('/admin/players');
  await page.getByRole('searchbox', { name: 'Hľadať hráča podľa mena' }).fill('Xyzzy');
  await expect(page.getByText('Nenašli sa žiadni hráči')).toBeVisible();
});

test('ADM-003 AC2: choosing a division shows only its players', async ({ page }) => {
  await fakeServer(page);
  await page.goto('/admin/players');
  await page.getByRole('combobox', { name: 'Filtrovať podľa kategórie' }).selectOption('d2');
  await expect(page.getByRole('row', { name: /Ján Varga/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /Mária Kováčová/ })).toHaveCount(0);
});

test('ADM-003 AC1: a failed answer shows the error with a way to retry', async ({ page }) => {
  await fakeServer(page, { playersStatus: 500 });
  await page.goto('/admin/players');
  await expect(page.getByRole('alert')).toContainText('Nastala neočakávaná chyba servera');
  await expect(page.getByRole('button', { name: 'Skúsiť znova' })).toBeVisible();
});

test('ADM-003 AC1: the list is usable at phone size: targets are 44 px and the page does not scroll sideways', async ({ page }, testInfo) => {
  await fakeServer(page);
  await page.goto('/admin/players');
  await expect(page.getByRole('row', { name: /Mária Kováčová/ })).toBeVisible();
  const phone = testInfo.project.name === 'phone-webkit';
  if (phone) {
    expect((await page.getByRole('searchbox').boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect((await page.getByRole('combobox', { name: 'Filtrovať podľa kategórie' }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  // The table scrolls inside its panel; the page itself does not.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
