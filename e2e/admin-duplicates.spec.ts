import { expect, test, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expectWait = expect.configure({ timeout: 15000 });

// Synthetic players (Slovak sample names, docs/05-slovak.md). The contact fields are filled on purpose: the section never
// shows them (REG-004 AC2 shows what helps the admin decide, not contact data).
interface FakePlayer {
  id: string;
  name: string;
  age: number;
  sex: string;
  phone: string;
  email: string;
  status: string;
  source: string;
  divisionId: string;
  createdAt: string;
}

const DIVISIONS = [{ id: 'd1', name: 'Muži 18–35', stage: 'groups' }];
const K = '11111111-1111-4111-8111-111111111111';
const R = '22222222-2222-4222-8222-222222222222';

const player = (id: string, name: string, createdAt: string): FakePlayer => ({
  id,
  name,
  age: 34,
  sex: 'F',
  phone: '+421 900 000 001',
  email: 'duplicates@example.test',
  status: 'active',
  source: 'qr',
  divisionId: 'd1',
  createdAt,
});

/**
 * The fake server: the duplicates route answers the pairs of the shared copy (same rule as the server, names without case
 * and diacritics), and the merge route removes the other record, or answers a refusal when `refuse` is set.
 */
async function fakeServer(page: Page, opts: { refuse?: boolean } = {}) {
  let db: FakePlayer[] = [player(K, 'Mária Kováčová', '2026-12-01T08:00:00.000Z'), player(R, 'Maria Kovacova', '2026-12-05T08:00:00.000Z')];
  await page.route('**/api/auth/get-session', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ session: { id: 's' }, user: { id: 'u', name: 'Správca Test' } }) }),
  );
  await page.route('**/api/public/tournament', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: DIVISIONS }) }),
  );
  // Registered first, so the more specific routes below take their requests.
  await page.route('**/api/admin/players**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ players: db }) }));
  await page.route('**/api/admin/players/duplicates', (route) => {
    const key = (p: FakePlayer) => `${p.name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()}|${p.age}`;
    const pairs = [];
    for (const a of db) for (const b of db) if (key(a) === key(b) && a.createdAt < b.createdAt) pairs.push({ reason: 'same_name_and_age', a, b });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ pairs }) });
  });
  await page.route('**/api/admin/players/merge', (route) => {
    if (opts.refuse) {
      return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ code: 'CONFLICT', reason: 'DIVISIONS_DIFFER', matchIds: [] }) });
    }
    const body = JSON.parse(route.request().postData() ?? '{}') as { keepId: string; removeId: string };
    db = db.filter((p) => p.id !== body.removeId);
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ keptId: body.keepId, movedMatches: 0, movedMembership: false }) });
  });
}

const pairItems = (page: Page) => page.locator('li.admin-duplicate-pair');

test('REG-004 AC2: the pairs of possible duplicates are shown with their records and no contact details', async ({ page }) => {
  await fakeServer(page);
  await page.goto('/admin/players');
  await expectWait(page.getByRole('heading', { name: 'Možná duplicita: 1 dvojica' })).toBeVisible();
  await expect(pairItems(page)).toHaveCount(1);
  await expect(pairItems(page).first()).toContainText('Maria Kovacova');
  const body = await page.locator('body').innerText();
  expect(body).not.toContain('+421');
  expect(body).not.toContain('duplicates@example.test');
});

test('REG-004 AC2: the merge stays off until a record is picked, then the dialog says what happens and the merge is reported', async ({ page }) => {
  await fakeServer(page);
  await page.goto('/admin/players');
  await expectWait(pairItems(page).first()).toBeVisible();
  const merge = pairItems(page).first().getByRole('button', { name: /Zlúčiť záznamy hráča/ });
  await expect(merge).toBeDisabled();
  await expect(pairItems(page).first()).toContainText('Najprv vyberte, ktorý záznam zostane.');
  await pairItems(page).first().getByRole('radio').first().check();
  await expect(merge).toBeEnabled();
  await merge.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Záznam hráča Maria Kovacova sa zmaže a nedá sa obnoviť.');
  await expect(dialog.getByRole('button', { name: 'Zrušiť' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Zlúčiť záznamy' }).click();
  await expect(page.getByText('Hráč Maria Kovacova bol zlúčený do hráča Mária Kováčová.')).toBeFocused();
  await expect(pairItems(page)).toHaveCount(0);
});

test('REG-004 AC2: a refused merge shows its own text in the pair, and the choice is kept', async ({ page }) => {
  await fakeServer(page, { refuse: true });
  await page.goto('/admin/players');
  await expectWait(pairItems(page).first()).toBeVisible();
  await pairItems(page).first().getByRole('radio').first().check();
  await pairItems(page).first().getByRole('button', { name: /Zlúčiť záznamy hráča/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Zlúčiť záznamy' }).click();
  await expect(pairItems(page).first().getByRole('alert')).toContainText('rôznych kategóriách');
  await expect(pairItems(page).first().getByRole('radio').first()).toBeChecked();
});

test('REG-004 AC2: the controls are 44 px high and the page does not scroll sideways', async ({ page }, testInfo) => {
  await fakeServer(page);
  await page.goto('/admin/players');
  await expectWait(pairItems(page).first()).toBeVisible();
  const radio = pairItems(page).first().locator('label.admin-duplicate-record').first();
  expect((await radio.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  const merge = pairItems(page).first().getByRole('button', { name: /Zlúčiť záznamy hráča/ });
  expect((await merge.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  if (testInfo.project.name === 'phone-webkit') {
    // Phone: the two records stack, so the pair is taller than wide.
    const first = await pairItems(page).first().locator('label.admin-duplicate-record').nth(0).boundingBox();
    const second = await pairItems(page).first().locator('label.admin-duplicate-record').nth(1).boundingBox();
    expect(second!.y).toBeGreaterThan(first!.y);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
