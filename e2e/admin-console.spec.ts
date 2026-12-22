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
  await page.route('**/api/admin/t/*/divisions', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  // The players list answers with no players, so its screen shows its empty state.
  await page.route('**/api/admin/t/*/players**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"players":[]}' }));
  await page.route('**/api/admin/t/*/players/duplicates', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"pairs":[]}' }));
  await page.route('**/api/public/tournament', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] }) }),
  );
  // The details form (ADM-002 AC1) reads the tournament behind the session; synthetic values only.
  // ADM-002 item 2: the start and complete answers. These specs never press them, so a refusal is the answer if they are asked.
  await page.route('**/api/admin/t/*/tournament/*', (route) =>
    route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: 'INVALID_STATE', field: 'status' }) }),
  );
  await page.route('**/api/admin/t/*/tournament', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ADMIN_TOURNAMENT) }));
  // The divisions screen (admin-divisions.spec.ts) reads these two; an empty tournament answers them.
  await page.route('**/api/admin/t/*/divisions**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
}

const ADMIN_TOURNAMENT = { name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', status: 'Draft', refereePinSet: false, version: 'v1' };

const SECTIONS = [
  ['setup', 'Nastavenie turnaja'],
  ['divisions', 'Vekové kategórie'],
  ['players', 'Hráči'],
  ['groups', 'Náhľad skupín'],
  ['bracket', 'Play-off pavúk'],
  ['control', 'Živá réžia'],
  ['issues', 'Hlásenia rozhodcov'],
  ['audit', 'Záznam zmien'],
  ['export', 'Export údajov'],
] as const;

test('ADM-001 AC2, ADM-011 AC8: a chosen tournament opens on its first section and every section is its own guarded route under /admin/t/<id>/', async ({ page }, testInfo) => {
  await fakeServer(page, { user: { name: 'Správca Test' } });
  await page.goto('/admin/t/t1');
  await expect(page).toHaveURL(/\/admin\/t\/t1\/setup$/);
  const phone = testInfo.project.name === 'phone-webkit';
  // The sidebar is the desktop frame; the phone gets the scrolling navigation row, as in the prototype.
  await expect(page.locator('.admin-sidebar')).toBeVisible({ visible: !phone });
  await expect(page.locator('.admin-mobile-nav')).toBeVisible({ visible: phone });
  const nav = page.locator(phone ? '.admin-mobile-nav' : '.admin-navigation');
  for (const [id, title] of SECTIONS) {
    await nav.locator(`a[href="/admin/t/t1/${id}"]`).click();
    await expect(page).toHaveURL(new RegExp(`/admin/t/t1/${id}$`));
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
    await expect(nav.locator('a[aria-current="page"]')).toHaveCount(1);
    // The players, divisions, groups, bracket, control room, audit log and export have their own screens; the other sections still show the placeholder.
    if (id === 'divisions') await expect(page.getByText('Zatiaľ nie sú žiadne kategórie.')).toBeVisible();
    else if (id === 'groups') await expect(page.getByText('Zatiaľ nie sú žiadne kategórie')).toBeVisible();
    else if (id === 'bracket') await expect(page.getByText('Zatiaľ nie sú žiadne kategórie')).toBeVisible();
    else if (id === 'setup') await expect(page.getByLabel('NÁZOV TURNAJA')).toHaveValue('Rally Open');
    else if (id === 'control') await expect(page.getByRole('region', { name: 'Tabuľa stolov' })).toBeVisible();
    else if (id === 'audit') await expect(page.getByRole('region', { name: 'Nedávna aktivita' })).toBeVisible();
    else if (id === 'export') await expect(page.getByRole('heading', { name: 'Rozpis zápasov' })).toBeVisible();
    else if (id !== 'players') await expect(page.getByText('Táto časť správy sa ešte pripravuje.')).toBeVisible();
  }
});

test('ADM-001 AC2: targets are 44 px and the page does not scroll sideways', async ({ page }, testInfo) => {
  await fakeServer(page);
  await page.goto('/admin/t/t1/setup');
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

test('ADM-020 AC1, AC4, AC5: the row of links sits under the header, 44 px tall, without sideways page scroll; TV mode opens in a new tab', async ({ page }) => {
  await fakeServer(page);
  await page.goto('/admin/t/t1/setup');
  const row = page.getByRole('navigation', { name: 'Odkazy na turnaj a návod' });
  const links = row.getByRole('link');
  await expect(links).toHaveCount(4);
  const header = (await page.locator('.admin-header').boundingBox())!;
  expect((await row.boundingBox())!.y).toBeGreaterThanOrEqual(header.y + header.height - 1);
  for (let i = 0; i < 4; i += 1) expect((await links.nth(i).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await links.nth(3).scrollIntoViewIfNeeded();
  await expect(links.nth(3)).toBeInViewport();
  for (const width of [360, page.viewportSize()!.width]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), String(width)).toBeLessThanOrEqual(0);
  }
  const popup = page.waitForEvent('popup');
  await row.getByRole('link', { name: 'TV režim' }).click();
  expect((await popup).url()).toMatch(/\/t\/t1\/tv$/);
  await expect(page).toHaveURL(/\/admin\/t\/t1\/setup$/);
});

test('ADM-014 AC1-AC4: each section heading has a 44 px help button; a tap (phone) or hover (TV) shows its text, and Escape or a tap outside closes it', async ({ page }, testInfo) => {
  await fakeServer(page);
  const phone = testInfo.project.name === 'phone-webkit';
  for (const [id, title] of SECTIONS) {
    await page.goto(`/admin/t/t1/${id}`);
    const button = page.getByRole('button', { name: `Nápoveda: ${title}` });
    await expect(button).toBeVisible();
    const box = (await button.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    const bubble = page.getByRole('tooltip');
    await expect(bubble).toBeHidden();
    if (phone) await button.tap();
    else await button.hover();
    await expect(bubble).toBeVisible();
    await expect(bubble).not.toBeEmpty();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    // The open bubble stays inside the screen: the page does not scroll sideways.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, id).toBeLessThanOrEqual(0);
    if (phone) {
      await page.getByRole('heading', { level: 1, name: title }).tap();
      await expect(bubble).toBeHidden();
      await button.tap();
      await expect(bubble).toBeVisible();
    }
    await page.keyboard.press('Escape');
    if (!phone) await page.mouse.move(0, 0);
    await expect(bubble).toBeHidden();
  }
});

test('ADM-001 AC2: the header shows who is signed in and the tournament, only from the server answers', async ({ page }, testInfo) => {
  await fakeServer(page, { user: { name: 'Správca Test' } });
  await page.goto('/admin/t/t1/setup');
  if (testInfo.project.name === 'tv-webkit') {
    await expect(page.getByText('Správca Test')).toBeVisible();
    await expect(page.getByRole('complementary').getByText('Rally Open')).toBeVisible();
  }
});

test('ADM-001 AC2: sign-out works and the console is closed afterwards', async ({ page }) => {
  await fakeServer(page);
  await page.goto('/admin/t/t1/players');
  await page.getByRole('button', { name: 'Odhlásiť sa' }).click();
  await expect(page).toHaveURL(/\/admin\/sign-in$/);
  // Let the sign-in screen settle first, so a late address update of the old page cannot interrupt the next visit.
  await expect(page.getByLabel('E-MAIL')).toBeVisible();
  // The guard redirects while the page loads, which Playwright reports as an interrupted navigation; the URL is what counts.
  await page.goto('/admin/t/t1/players', { waitUntil: 'commit' }).catch(() => undefined);
  await expect(page).toHaveURL(/\/admin\/sign-in\?/);
});

test('ADM-001 AC2: a failed sign-out stays in the console and says so', async ({ page }) => {
  await fakeServer(page, { signOutStatus: 500 });
  await page.goto('/admin/t/t1/players');
  await page.getByRole('button', { name: 'Odhlásiť sa' }).click();
  await expect(page.getByRole('alert')).toContainText('Odhlásenie sa nepodarilo');
  await expect(page).toHaveURL(/\/admin\/t\/t1\/players$/);
});

test('ADM-002 AC1: the details form loads, saves name, venue and date with the version it showed, and keeps 44 px targets', async ({ page }) => {
  await fakeServer(page);
  let sent: unknown = null;
  await page.route('**/api/admin/t/*/tournament', (route) => {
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
  await page.goto('/admin/t/t1/setup');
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

test('ADM-004 AC1-AC2: the admin sets the referee PIN, a change asks first, and the typed PIN is cleared after a save (phone and TV)', async ({ page }, testInfo) => {
  await fakeServer(page);
  // The tournament answer changes with the PIN: a set PIN is only a flag, as on the server (the hash is never sent).
  const stored: Record<string, unknown> = { ...ADMIN_TOURNAMENT };
  const sent: Array<Record<string, unknown>> = [];
  await page.route('**/api/admin/t/*/tournament', async (route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      sent.push(body);
      if (typeof body.refereePin === 'string') Object.assign(stored, { refereePinSet: true });
      Object.assign(stored, { version: `v${sent.length + 1}` });
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(stored) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(stored) });
  });
  const phone = testInfo.project.name === 'phone-webkit';
  await page.goto('/admin/t/t1/setup');
  await expect(page.getByLabel('NÁZOV TURNAJA')).toHaveValue('Rally Open');
  await expect(page.getByText('PIN zatiaľ nie je nastavený.')).toBeVisible();
  // ADM-004 item 11 e: no warning box while no PIN is set (the button reads "Uložiť PIN").
  await expect(page.getByText(/Zmena PIN-u odhlási všetkých rozhodcov naraz/)).toBeHidden();

  const pin = page.getByLabel('SPOLOČNÝ PIN ROZHODCOV');
  await expect(pin).toHaveAttribute('inputmode', 'numeric');
  await expect(pin).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: 'Zobraziť PIN', exact: true }).click();
  await expect(pin).toHaveAttribute('type', 'text');
  await pin.fill('0472');
  await expect(pin).toHaveValue('0472');
  await page.getByRole('button', { name: /^Uložiť PIN$/ }).click();
  await expect(page.getByText('PIN je uložený. Rozhodcovia sa ním môžu prihlásiť.')).toBeVisible();
  await expect(pin).toHaveValue('');
  expect(sent).toEqual([{ refereePin: '0472', expectedVersion: 'v1' }]);
  expect(page.url()).not.toContain('0472');

  // A PIN is set now: a change asks for a confirmation first and sends nothing until it is confirmed.
  await expect(page.getByText('PIN je nastavený.', { exact: false })).toBeVisible();
  await pin.fill('51830276');
  // ADM-004 item 11 d: with a PIN set the button reads "Zmeniť PIN"; on the phone the first tap shows the warning only.
  const change = page.getByRole('button', { name: 'Zmeniť PIN', exact: true });
  if (phone) {
    await change.tap();
    await expect(page.getByRole('tooltip').filter({ hasText: 'Zmena PIN-u odhlási všetkých rozhodcov naraz' })).toBeVisible();
    expect(sent).toHaveLength(1);
    await change.tap();
  } else {
    await change.click();
  }
  await expect(page.getByText('Naozaj zmeniť PIN?')).toBeVisible();
  expect(sent).toHaveLength(1);
  await page.getByRole('button', { name: 'Áno, zmeniť PIN', exact: true }).click();
  await expect(page.getByText(/PIN je zmenený\. Všetci rozhodcovia boli odhlásení/)).toBeVisible();
  expect(sent[1]).toEqual({ refereePin: '51830276', expectedVersion: 'v2' });

  if (phone) {
    const boxes = await Promise.all([
      page.getByRole('button', { name: 'Skryť PIN', exact: true }).boundingBox(),
      page.getByRole('button', { name: 'Vygenerovať PIN', exact: true }).boundingBox(),
    ]);
    for (const box of boxes) expect(box!.height).toBeGreaterThanOrEqual(44);
  }
});
