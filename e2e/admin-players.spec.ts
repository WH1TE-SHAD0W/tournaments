import { expect as baseExpect, test, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

/** A player as the fake admin answer carries it: the contact fields and the token hash included, on purpose. */
type FakePlayer = {
  id: string;
  name: string;
  age: number | null;
  sex: string | null;
  phone: string | null;
  email: string | null;
  personalTokenHash: string;
  status: string;
  source: string;
  divisionId: string | null;
  createdAt?: string;
};

// Synthetic players (Slovak sample names, docs/05-slovak.md). The answer carries contact fields on purpose:
// the list must not show them (ADM-003 AC1).
const PLAYERS: FakePlayer[] = [
  { id: 'p1', name: 'Mária Kováčová', age: 34, sex: 'F', phone: '+421 900 000 001', email: 'maria@example.test', personalTokenHash: 'hash-not-real', status: 'active', source: 'qr', divisionId: 'd1' },
  { id: 'p2', name: 'Peter Novák', age: null, sex: null, phone: null, email: null, personalTokenHash: 'hash-not-real', status: 'pending', source: 'admin', divisionId: null },
  { id: 'p3', name: 'Ján Varga', age: 12, sex: 'M', phone: null, email: null, personalTokenHash: 'hash-not-real', status: 'waitlist', source: 'qr', divisionId: 'd2' },
];
const DIVISIONS = [
  { id: 'd1', name: 'Muži 18–35', stage: 'groups' },
  { id: 'd2', name: 'Deti do 18', stage: 'groups' },
];

// The bulk move ticks players, and only active players have a tick box (REG-005 AC2, DIV-003): these tests start with
// the two waiting players accepted, as the server would have them.
const ACCEPTED_WAITING = PLAYERS.map((p) => (p.id === 'p2' || p.id === 'p3' ? { ...p, status: 'active' } : p));

// Lower case without diacritics: the server's unaccent search compares names this way (I18N-006).
const fold = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Better Auth shapes (dist/api/routes/session.mjs): get-session answers {session, user} or null.
// The list, the add and the edit routes share one mutable copy of the players, so a refresh shows what was saved.
async function fakeServer(page: Page, opts: { players?: FakePlayer[]; playersStatus?: number; withdrawFailOnce?: number } = {}) {
  const db: FakePlayer[] = (opts.players ?? PLAYERS).map((p) => ({ ...p }));
  let withdrawFailed = false;
  await page.route('**/api/auth/get-session', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ session: { id: 's' }, user: { id: 'u', name: 'Správca Test' } }) }),
  );
  await page.route('**/api/public/tournament', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: DIVISIONS }) }),
  );
  await page.route('**/api/admin/t/*/players**', async (route) => {
    const request = route.request();
    const withdrawMatch = /\/api\/admin\/t\/[^/]+\/players\/([^/]+)\/withdraw$/.exec(new URL(request.url()).pathname);
    if (request.method() === 'POST' && withdrawMatch) {
      if (opts.withdrawFailOnce && !withdrawFailed) {
        withdrawFailed = true;
        return route.fulfill({ status: opts.withdrawFailOnce, contentType: 'application/json', body: JSON.stringify({ code: 'INTERNAL_ERROR' }) });
      }
      const target = db.find((p) => p.id === withdrawMatch[1]);
      if (!target) return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'NOT_FOUND' }) });
      target.status = 'withdrawn';
      target.divisionId = null;
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ player: target }) });
    }
    if (request.method() === 'POST') {
      const body: { name: string; age: number; sex: string; phone?: string | null; email?: string | null } = request.postDataJSON();
      const created: FakePlayer = { id: `p${db.length + 10}`, name: body.name, age: body.age, sex: body.sex, phone: body.phone ?? null, email: body.email ?? null, personalTokenHash: 'hash-not-real', status: 'active', source: 'admin', divisionId: null };
      db.push(created);
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ player: created, personalToken: 'test-token-not-real' }) });
    }
    if (request.method() === 'PATCH') {
      const id = new URL(request.url()).pathname.split('/').pop();
      const target = db.find((p) => p.id === id);
      if (!target) return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'NOT_FOUND' }) });
      Object.assign(target, request.postDataJSON());
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ player: target }) });
    }
    if (opts.playersStatus && opts.playersStatus >= 300) {
      return route.fulfill({ status: opts.playersStatus, contentType: 'application/json', body: JSON.stringify({ code: 'INTERNAL_ERROR' }) });
    }
    const url = new URL(request.url());
    const q = url.searchParams.get('q');
    const divisionId = url.searchParams.get('divisionId');
    const list = db.filter((p) => (!divisionId || p.divisionId === divisionId) && (!q || fold(p.name).includes(fold(q))));
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ players: list }) });
  });
  await page.route('**/api/admin/t/*/players/duplicates', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"pairs":[]}' }));
}

test('ADM-003 AC1: the list shows name, age, sex, status, source and division, and never the contact fields', async ({ page }) => {
  await fakeServer(page);
  await page.goto('/admin/t/t1/players');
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
  await page.goto('/admin/t/t1/players');
  const row = page.getByRole('row', { name: /Peter Novák/ });
  await expect(row).toBeVisible();
  await expect(row).not.toContainText('null');
  await expect(row.getByRole('cell').nth(4)).not.toHaveText('0');
  await expect(row.getByRole('cell').nth(5)).not.toHaveText('0');
});

test('ADM-003 AC2: a name typed without diacritics finds the player', async ({ page }) => {
  await fakeServer(page);
  await page.goto('/admin/t/t1/players');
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
  await page.goto('/admin/t/t1/players');
  await page.getByRole('searchbox', { name: 'Hľadať hráča podľa mena' }).fill('Xyzzy');
  await expect(page.getByText('Nenašli sa žiadni hráči')).toBeVisible();
});

test('ADM-003 AC2: choosing a division shows only its players', async ({ page }) => {
  await fakeServer(page);
  await page.goto('/admin/t/t1/players');
  await page.getByRole('combobox', { name: 'Filtrovať podľa kategórie' }).selectOption('d2');
  await expect(page.getByRole('row', { name: /Ján Varga/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /Mária Kováčová/ })).toHaveCount(0);
});

test('ADM-003 AC1: a failed answer shows the error with a way to retry', async ({ page }) => {
  await fakeServer(page, { playersStatus: 500 });
  await page.goto('/admin/t/t1/players');
  // The review has its own read and its own panel (REG-005 AC2): this test looks at the table's panel.
  const panel = page.locator('.admin-players-error').filter({ hasText: 'Nastala neočakávaná chyba servera' });
  await expect(panel).toContainText('Nastala neočakávaná chyba servera');
  await expect(panel.getByRole('button', { name: 'Skúsiť znova' })).toBeVisible();
});

test('REG-007 AC1: an admin adds a player; the list shows the new player and the focus goes back to the button', async ({ page }) => {
  await fakeServer(page);
  await page.goto('/admin/t/t1/players');
  await expect(page.getByRole('row', { name: /Mária Kováčová/ })).toBeVisible();
  const open = page.getByRole('button', { name: 'Pridať hráča' });
  await open.click();
  await expect(page.getByLabel(/Meno a priezvisko/)).toBeFocused();
  await page.getByLabel(/Meno a priezvisko/).fill('Lucia Szabová');
  await page.getByLabel(/^Vek/).fill('29');
  await page.getByLabel(/^Pohlavie/).selectOption('F');
  await page.locator('form.admin-form-grid').getByRole('button', { name: 'Pridať hráča' }).click();
  await expect(page.getByText('Hráč bol pridaný.')).toBeVisible();
  await expect(page.getByRole('row', { name: /Lucia Szabová/ })).toBeVisible();
  await expect(page.locator('form.admin-form-grid')).toHaveCount(0);
  // REG-007 AC8 (#1632): the player's link is shown first; closing it gives the focus back.
  await page.getByRole('dialog').getByRole('button', { name: 'Hotovo' }).click();
  await expect(open).toBeFocused();
});

test('REG-007 AC1: an admin edits a player; only the changed name is saved and the list shows it', async ({ page }) => {
  await fakeServer(page);
  await page.goto('/admin/t/t1/players');
  await page.getByRole('button', { name: 'Upraviť hráča Mária Kováčová' }).click();
  await expect(page.getByLabel(/Meno a priezvisko/)).toHaveValue('Mária Kováčová');
  await page.getByLabel(/Meno a priezvisko/).fill('Mária Balážová');
  await page.getByRole('button', { name: 'Uložiť zmeny' }).click();
  await expect(page.getByText('Zmeny boli uložené.')).toBeVisible();
  await expect(page.getByRole('row', { name: /Mária Balážová/ })).toBeVisible();
});

test('REG-007 AC1: an admin withdraws a player after a confirmation; the list shows him as withdrawn', async ({ page }) => {
  await fakeServer(page);
  await page.goto('/admin/t/t1/players');
  await page.getByRole('button', { name: 'Odhlásiť hráča Mária Kováčová' }).click();
  const dialog = page.getByRole('dialog', { name: 'Odhlásiť hráča Mária Kováčová?' });
  // The safe default has the focus when the dialog opens.
  await expect(dialog.getByRole('button', { name: 'Zrušiť' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Odhlásiť hráča' }).click();
  await expect(page.getByText('Hráč Mária Kováčová je odhlásený.')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('row', { name: /Mária Kováčová/ }).getByText('Odhlásený')).toBeVisible();
});

test('REG-007 AC1: at phone size the withdraw dialog is usable: buttons are 44 px and Escape closes it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await fakeServer(page);
  await page.goto('/admin/t/t1/players');
  await page.getByRole('button', { name: 'Odhlásiť hráča Mária Kováčová' }).click();
  const dialog = page.getByRole('dialog');
  for (const name of ['Zrušiť', 'Odhlásiť hráča']) {
    const box = await dialog.getByRole('button', { name }).boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('REG-007 AC1: after a failed answer the focus stays in the dialog: Tab stays inside, Escape closes it', async ({ page }) => {
  await fakeServer(page, { withdrawFailOnce: 500 });
  await page.goto('/admin/t/t1/players');
  await page.getByRole('button', { name: 'Odhlásiť hráča Mária Kováčová' }).click();
  const dialog = page.getByRole('dialog', { name: 'Odhlásiť hráča Mária Kováčová?' });
  await dialog.getByRole('button', { name: 'Odhlásiť hráča' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Hráč nebol odhlásený. Nič sa nezmenilo.');
  for (let i = 0; i < 4; i += 1) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.querySelector('.admin-dialog')?.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('REG-007 AC1: a long one-word name at phone size fits the dialog: no sideways scroll, and the close box is 44 px', async ({ page }) => {
  const LONG = 'Dlhomenovzdialeneokrajovanova';
  await page.setViewportSize({ width: 390, height: 844 });
  await fakeServer(page, { players: [{ ...PLAYERS[0], name: LONG }, PLAYERS[1], PLAYERS[2]] });
  await page.goto('/admin/t/t1/players');
  await page.getByRole('button', { name: `Odhlásiť hráča ${LONG}` }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading')).toContainText(LONG);
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(sideways).toBe(false);
  const close = await dialog.getByRole('button', { name: 'Zavrieť formulár' }).boundingBox();
  expect(close?.width ?? 0).toBeGreaterThanOrEqual(44);
  expect(close?.height ?? 0).toBeGreaterThanOrEqual(44);
});

test('REG-007 AC1: Escape asks before a form with changes is closed', async ({ page }) => {
  await fakeServer(page);
  await page.goto('/admin/t/t1/players');
  await page.getByRole('button', { name: 'Pridať hráča' }).click();
  await page.getByLabel(/Meno a priezvisko/).fill('Lucia');
  await page.getByLabel(/Meno a priezvisko/).press('Escape');
  await expect(page.getByText('Máte neuložené zmeny. Naozaj chcete formulár zavrieť?')).toBeVisible();
  await page.getByRole('button', { name: 'Pokračovať v úprave' }).click();
  await expect(page.locator('form.admin-form-grid')).toBeVisible();
});

test('ADM-003 AC1: the list and the form are usable at phone size: targets are 44 px and the page does not scroll sideways', async ({ page }, testInfo) => {
  await fakeServer(page);
  await page.goto('/admin/t/t1/players');
  await expect(page.getByRole('row', { name: /Mária Kováčová/ })).toBeVisible();
  const phone = testInfo.project.name === 'phone-webkit';
  if (phone) {
    expect((await page.getByRole('searchbox').boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect((await page.getByRole('combobox', { name: 'Filtrovať podľa kategórie' }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await page.getByRole('button', { name: 'Pridať hráča' }).click();
  await expect(page.getByLabel(/Meno a priezvisko/)).toBeVisible();
  // A player under 16 shows the parent or guardian checkbox; it, the public-name checkbox (REG-008) and the form buttons are 44 px high on a phone.
  await page.locator('#player-form-age').fill('12');
  if (phone) {
    for (const label of ['Zobraziť meno hráča verejne', 'Mám súhlas zákonného zástupcu'])
      expect((await page.locator('.admin-consent', { hasText: label }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect((await page.getByRole('button', { name: 'Zrušiť' }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect((await page.locator('form.admin-form-grid button[type=submit]').boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  // The table scrolls inside its panel; the page itself does not.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

/** The bulk move route on top of `fakeServer`: records each body and the request id, answers a move as the server does. */
async function fakeMove(page: Page) {
  const moves: { body: { playerIds: string[]; targetDivisionId: string }; requestId: string | null }[] = [];
  await page.route('**/api/admin/t/*/divisions/move-players', async (route) => {
    const request = route.request();
    if (request.method() !== 'POST') return route.fallback();
    moves.push({ body: request.postDataJSON(), requestId: request.headers()['x-request-id'] ?? null });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ movedCount: moves[moves.length - 1].body.playerIds.length }) });
  });
  await page.route('**/api/admin/t/*/divisions/*/groups', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  return moves;
}

test('DIV-003 AC1 and AC2: two selected players move to another division; the list shows the result and the bar is gone', async ({ page }) => {
  await fakeServer(page, { players: ACCEPTED_WAITING });
  const moves = await fakeMove(page);
  await page.goto('/admin/t/t1/players');
  await page.getByRole('checkbox', { name: 'Vybrať hráča Peter Novák' }).check();
  await page.getByRole('checkbox', { name: 'Vybrať hráča Mária Kováčová' }).check();
  const bar = page.getByRole('region', { name: 'Hromadný presun hráčov' });
  await expect(bar.getByRole('status')).toHaveText('Vybraní 2 hráči');
  await bar.getByRole('combobox', { name: 'Presunúť vybraných hráčov do' }).selectOption({ label: 'Deti do 18' });
  await bar.getByRole('button', { name: 'Presunúť vybraných' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Presunutí 2 hráči do kategórie Deti do 18.' })).toBeVisible();
  await expect(bar).toHaveCount(0);
  expect(moves).toHaveLength(1);
  expect(moves[0].body).toEqual({ playerIds: ['p1', 'p2'], targetDivisionId: 'd2' });
});

test('DIV-003 AC1: the bulk bar sits above the table, so it never covers the last row', async ({ page }) => {
  await fakeServer(page, { players: ACCEPTED_WAITING });
  await fakeMove(page);
  await page.goto('/admin/t/t1/players');
  await page.getByRole('checkbox', { name: 'Vybrať hráča Ján Varga' }).check();
  const bar = page.getByRole('region', { name: 'Hromadný presun hráčov' });
  const table = page.getByRole('table', { name: 'Zoznam hráčov turnaja' });
  const barBox = await bar.boundingBox();
  const tableBox = await table.boundingBox();
  expect(barBox && tableBox && barBox.y + barBox.height <= tableBox.y + 1).toBe(true);
  // Clearing the only selection hides the bar again.
  await page.getByRole('checkbox', { name: 'Vybrať hráča Ján Varga' }).uncheck();
  await expect(bar).toHaveCount(0);
});

test('DIV-003 AC2 and phone layout: with the bulk bar open the controls are 44 px and the page does not scroll sideways', async ({ page }) => {
  await fakeServer(page, { players: ACCEPTED_WAITING });
  await fakeMove(page);
  await page.goto('/admin/t/t1/players');
  await page.getByRole('checkbox', { name: 'Vybrať hráča Peter Novák' }).check();
  const bar = page.getByRole('region', { name: 'Hromadný presun hráčov' });
  await expect(bar).toBeVisible();
  // The row's box is its 44 px wrapper; the native checkbox sits inside it.
  const controls = [
    page.getByRole('checkbox', { name: 'Vybrať hráča Peter Novák' }).locator('xpath=..'),
    bar.getByRole('combobox', { name: 'Presunúť vybraných hráčov do' }),
    bar.getByRole('button', { name: 'Presunúť vybraných' }),
  ];
  for (const control of controls) {
    const box = await control.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('ADM-003 AC7: a column header sorts the list, both ways, and is a 44 px target', async ({ page }) => {
  await fakeServer(page);
  await page.goto('/admin/t/t1/players');
  const table = page.getByRole('table');
  await expect(table.getByRole('row', { name: /Mária Kováčová/ })).toBeVisible();
  const age = table.getByRole('columnheader', { name: 'VEK' });
  const button = age.getByRole('button', { name: 'VEK' });
  expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  const first = table.locator('tbody tr').first();
  await button.click();
  await expect(age).toHaveAttribute('aria-sort', 'ascending');
  await expect(first).toContainText('Ján Varga');
  await button.press('Enter');
  await expect(age).toHaveAttribute('aria-sort', 'descending');
  await expect(first).toContainText('Mária Kováčová');
  // The player with no age stays last in both directions.
  await expect(table.locator('tbody tr').last()).toContainText('Peter Novák');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('ADM-003 AC10: at phone size the "Registrovaný" column shows the time, sorts both ways and the page does not scroll sideways', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const year = new Date().getFullYear();
  const times = [`${year}-03-28T14:05:00`, `${year}-03-04T08:07:00`, `${year}-03-30T09:00:00`];
  await fakeServer(page, { players: PLAYERS.map((p, i) => ({ ...p, createdAt: times[i] })) });
  await page.goto('/admin/t/t1/players');
  const table = page.getByRole('table');
  await expect(table.getByRole('row', { name: /Mária Kováčová/ })).toContainText('28. 3. 14:05');
  const head = table.getByRole('columnheader', { name: 'REGISTROVANÝ' });
  const button = head.getByRole('button', { name: 'REGISTROVANÝ' });
  expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await button.click();
  await expect(head).toHaveAttribute('aria-sort', 'ascending');
  await expect(table.locator('tbody tr').first()).toContainText('Peter Novák');
  await button.click();
  await expect(head).toHaveAttribute('aria-sort', 'descending');
  await expect(table.locator('tbody tr').first()).toContainText('Ján Varga');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
