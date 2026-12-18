import { expect as baseExpect, test, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

// REG-001 items 1-4 on the setup screen, against a fake of the admin answers (no server). Keys are made-up and say so.
// The phone and TV projects both run this file: the projected view is checked at both sizes, the print sheet by print media.
interface State {
  open: boolean;
  version: string;
  keys: number;
  currentKey: string | null;
}

const view = (state: State) => ({
  id: 'e2e',
  name: 'Rally Open',
  venue: 'Bratislava',
  date: '2026-12-29',
  status: 'Draft',
  refereePinSet: true,
  settings: {},
  registrationOpen: state.open,
  version: state.version,
});

// The session, the tournament and the window answer from `state`, the way the server does: an opening makes a new key and
// the old one stops; a close stops the key; each change moves the version.
async function fakeAdmin(page: Page, state: State) {
  await page.route('**/api/auth/get-session', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ session: { id: 's' }, user: { id: 'u', name: 'Správca Test' } }) }),
  );
  await page.route('**/api/admin/t/*/divisions', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  // The public check: a key opens the window only while it is the current one (the server answers the same).
  await page.route(/\/api\/register(\?|$)/, (route) => {
    const t = new URL(route.request().url()).searchParams.get('t') ?? '';
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ open: state.open, valid: state.open && t === state.currentKey, fields: { phone: false, email: false } }) });
  });
  await page.route('**/api/admin/t/*/tables', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  // ADM-002 item 2: the start and complete answers. These specs never press them, so a refusal is the answer if they are asked.
  await page.route('**/api/admin/t/*/tournament/*', (route) =>
    route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: 'INVALID_STATE', field: 'status' }) }),
  );
  await page.route(/\/api\/admin\/t\/[^/]+\/tournament\/?$/, async (route) => {
    const req = route.request();
    if (req.method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(view(state)) });
    const body = req.postDataJSON() as { registrationAction?: string; expectedVersion?: string };
    if (body.expectedVersion !== state.version) {
      return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ code: 'STALE_VERSION', current: view(state) }) });
    }
    if (body.registrationAction === 'open') {
      state.keys += 1;
      state.currentKey = `e2e-key-not-real-${state.keys}`;
      state.open = true;
      state.version = `v${state.keys + 1}`;
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...view(state), registrationKey: state.currentKey }) });
    }
    state.open = false;
    state.currentKey = null;
    state.version = `c${state.version}`;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(view(state)) });
  });
}

const freshState = (): State => ({ open: false, version: 'v1', keys: 0, currentKey: null });

test('REG-001 AC1: opening shows the QR code and the full address of this site, with copy and print', async ({ page }) => {
  const state = freshState();
  await fakeAdmin(page, state);
  await page.goto('/admin/t/t1/setup');
  await expect(page.getByRole('heading', { name: 'Registrácia hráčov' })).toBeVisible();
  await expect(page.getByText('Registrácia je zatvorená.')).toBeVisible();
  await page.getByRole('button', { name: 'Otvoriť registráciu' }).click();
  const origin = new URL(page.url()).origin;
  const address = page.locator('.registration-address');
  await expect(address).toHaveText(`${origin}/t/e2e/register?t=e2e-key-not-real-1`);
  await expect(page.getByRole('img', { name: 'QR kód na registráciu. Adresa je napísaná pod ním.' })).toBeVisible();
  // Opened on localhost (this test runs there): the screen says that phones cannot open this address.
  await expect(page.getByText(/Telefóny túto adresu z localhostu neotvoria/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Kopírovať adresu' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Vytlačiť' })).toBeVisible();
  // A phone screen does not scroll sideways; every control is at least 44 px high.
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(sideways).toBeLessThanOrEqual(0);
  for (const name of ['Kopírovať adresu', 'Vytlačiť', 'Zobraziť na celú obrazovku', 'Vytvoriť nový kód', 'Zavrieť registráciu']) {
    const box = await page.getByRole('button', { name }).boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
});

test('REG-001 AC1: the projected view is a full-screen white page with the code as large as the screen allows, and Escape gives the focus back', async ({ page }) => {
  const state = freshState();
  await fakeAdmin(page, state);
  await page.goto('/admin/t/t1/setup');
  await page.getByRole('button', { name: 'Otvoriť registráciu' }).click();
  const opener = page.getByRole('button', { name: 'Zobraziť na celú obrazovku' });
  await expect(opener).toBeVisible();
  await opener.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('img', { name: 'QR kód na registráciu. Adresa je napísaná pod ním.' })).toBeVisible();
  const viewport = page.viewportSize();
  expect(viewport).not.toBeNull();
  const box = await dialog.boundingBox();
  expect(box?.width ?? 0).toBeGreaterThanOrEqual((viewport?.width ?? 0) - 1);
  expect(box?.height ?? 0).toBeGreaterThanOrEqual((viewport?.height ?? 0) - 1);
  // The white is the page behind the dialog (the backdrop), which covers the whole screen.
  const background = await page.locator('.registration-large-backdrop').evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(background).toBe('rgb(255, 255, 255)');
  const qr = await dialog.getByRole('img', { name: 'QR kód na registráciu. Adresa je napísaná pod ním.' }).boundingBox();
  expect(qr).not.toBeNull();
  // The code is never smaller than 200 px, and never wider than the screen.
  expect(qr?.width ?? 0).toBeGreaterThanOrEqual(200);
  expect(qr?.width ?? 0).toBeLessThanOrEqual(viewport?.width ?? 0);
  expect(qr?.height ?? 0).toBeLessThanOrEqual(viewport?.height ?? 0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(opener).toBeFocused();
});

test('REG-001 AC1: in print media only one A4 page with the name, the code, the address and one instruction is shown, and other pages print unchanged', async ({ page }) => {
  const state = freshState();
  await fakeAdmin(page, state);
  await page.goto('/admin/t/t1/setup');
  await page.getByRole('button', { name: 'Otvoriť registráciu' }).click();
  await expect(page.locator('.registration-address')).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  // The sheet is a portal on the body: the page itself is hidden, and only the sheet shows.
  const sheet = page.locator('body > .registration-print-portal .registration-print-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('h2')).toHaveText('Rally Open');
  await expect(sheet.getByText('Naskenujte QR kód telefónom a vyplňte prihlášku.')).toBeVisible();
  await expect(sheet.locator('svg')).toBeVisible();
  await expect(page.locator('.admin-header')).toBeHidden();
  await expect(page.locator('.admin-setup-registration')).toBeHidden();
  // One A4 page high: the printable height is 297 mm less the 15 mm margins, which is 267 mm (about 1009 CSS pixels).
  const height = await sheet.evaluate((el) => el.scrollHeight);
  expect(height).toBeLessThanOrEqual(Math.floor((267 / 25.4) * 96));
  await page.emulateMedia({ media: 'screen' });
  await expect(sheet).toBeHidden();
  await expect(page.locator('.admin-header')).toBeVisible();
});

test('REG-001 AC1: printing a page without the sheet is unaffected: the admin frame prints as before', async ({ page }) => {
  const state = freshState();
  await fakeAdmin(page, state);
  await page.goto('/admin/t/t1/setup');
  await expect(page.getByRole('button', { name: 'Otvoriť registráciu' })).toBeVisible();
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.admin-header')).toBeVisible();
  await expect(page.locator('body > .registration-print-portal')).toHaveCount(0);
  await page.emulateMedia({ media: 'screen' });
});

test('REG-001 AC4: a new code asks first and names that the old code stops; after the confirmation the address changes', async ({ page }) => {
  const state = freshState();
  await fakeAdmin(page, state);
  await page.goto('/admin/t/t1/setup');
  await page.getByRole('button', { name: 'Otvoriť registráciu' }).click();
  await expect(page.locator('.registration-address')).toHaveText(/e2e-key-not-real-1$/);
  await page.getByRole('button', { name: 'Vytvoriť nový kód' }).click();
  const dialog = page.getByRole('dialog', { name: 'Vytvoriť nový kód?' });
  await expect(dialog.getByText('Starý kód prestane fungovať hneď.')).toBeVisible();
  await expect(page.locator('.registration-address')).toHaveText(/e2e-key-not-real-1$/);
  await dialog.getByRole('button', { name: 'Áno, vytvoriť nový kód' }).click();
  await expect(page.locator('.registration-address')).toHaveText(/e2e-key-not-real-2$/);
  await expect(page.getByText('Nový kód je vytvorený. Starý kód prestal fungovať; vytlačte nový.')).toBeVisible();
});

test('REG-001 AC3: closing asks first; after the confirmation the page says closed and the code is gone', async ({ page }) => {
  const state = freshState();
  await fakeAdmin(page, state);
  await page.goto('/admin/t/t1/setup');
  await page.getByRole('button', { name: 'Otvoriť registráciu' }).click();
  await expect(page.locator('.registration-address')).toBeVisible();
  await page.getByRole('button', { name: 'Zavrieť registráciu' }).click();
  const dialog = page.getByRole('dialog', { name: 'Zavrieť registráciu?' });
  await expect(dialog.getByRole('button', { name: 'Zrušiť' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Áno, zavrieť registráciu' }).click();
  await expect(page.getByText('Registrácia je zatvorená. Kód prestal fungovať.')).toBeVisible();
  await expect(page.locator('.registration-address')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Otvoriť registráciu' })).toBeVisible();
});
