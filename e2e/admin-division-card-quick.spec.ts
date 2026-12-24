import { expect as baseExpect, test, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

interface Division { id: string; name: string; minAge: number; maxAge: number; sexRule: 'any' | 'male' | 'female'; stage: string }
interface Player { id: string; divisionId: string | null; status: string; age: number | null; sex: 'M' | 'F' | null }
interface Sent { method: string; path: string; body: unknown }

// Synthetic data only: made-up ids and ages.
function state() {
  const pid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const divisions: Division[] = [
    { id: 'deti', name: 'Deti', minAge: 0, maxAge: 17, sexRule: 'any', stage: 'pool' },
    { id: 'm18', name: 'Muži 18–35', minAge: 18, maxAge: 35, sexRule: 'male', stage: 'pool' },
    { id: 'z18', name: 'Ženy 18–35', minAge: 18, maxAge: 35, sexRule: 'female', stage: 'pool' },
    { id: 'm36', name: 'Muži 36+', minAge: 36, maxAge: 120, sexRule: 'male', stage: 'started' },
    { id: 'z36', name: 'Ženy 36+', minAge: 36, maxAge: 120, sexRule: 'female', stage: 'pool' },
  ];
  const players: Player[] = [
    { id: pid(1), divisionId: 'deti', status: 'active', age: 10, sex: 'M' },
    { id: pid(2), divisionId: 'm18', status: 'active', age: 20, sex: 'M' },
    { id: pid(3), divisionId: 'z18', status: 'active', age: 22, sex: 'F' },
    { id: pid(4), divisionId: 'm36', status: 'active', age: 40, sex: 'M' },
  ];
  return { divisions, players, sent: [] as Sent[] };
}
type State = ReturnType<typeof state>;

async function fakeAdmin(page: Page, data: State) {
  await page.route('**/api/auth/get-session', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ session: { id: 's' }, user: { id: 'u', name: 'Správca Test' } }) }),
  );
  await page.route('**/api/public/tournament', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] }) }),
  );
  await page.route('**/api/admin/t/*/players', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ players: data.players.map((p) => ({ arrivedAt: '2026-12-29T07:30:00.000Z', ...p, name: 'Test', phone: null, email: null })) }) }),
  );
  await page.route('**/api/admin/t/*/divisions**', (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^\/api\/admin\/t\/[^/]+/, '');
    const body = req.postDataJSON() as Record<string, unknown> | null;
    const json = (status: number, payload: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
    if (req.method() === 'GET' && path === '/divisions') return json(200, data.divisions.map((d) => ({ ...d, bestOfOverrides: {} })));
    if (req.method() !== 'GET') data.sent.push({ method: req.method(), path, body });
    const found = data.divisions.find((d) => d.id === path.split('/').pop());
    if (req.method() === 'PATCH') {
      if (!found) return json(404, { code: 'NOT_FOUND' });
      if (found.stage !== 'pool') return json(409, { code: 'MATCH_LOCKED' });
      Object.assign(found, body);
      return json(200, found);
    }
    if (req.method() === 'DELETE') {
      if (!found) return json(404, { code: 'NOT_FOUND' });
      data.divisions = data.divisions.filter((d) => d !== found);
      return route.fulfill({ status: 204 });
    }
    if (req.method() === 'POST' && path === '/divisions/merge') {
      const b = body as { sourceDivisionIds: string[]; targetDivisionId: string };
      data.players = data.players.map((p) => (p.divisionId && b.sourceDivisionIds.includes(p.divisionId) ? { ...p, divisionId: b.targetDivisionId } : p));
      data.divisions = data.divisions.filter((d) => !b.sourceDivisionIds.includes(d.id));
      return json(200, data.divisions.find((d) => d.id === b.targetDivisionId));
    }
    return json(404, { code: 'NOT_FOUND' });
  });
}

async function open(page: Page, data: State) {
  await fakeAdmin(page, data);
  await page.goto('/admin/t/t1/divisions');
  await expect(page.getByRole('region', { name: 'Deti', exact: true })).toBeVisible();
}

test('DIV-003 AC1: each card shows a monogram badge in its colour and its share of the players', async ({ page }) => {
  const data = state();
  await open(page, data);
  const card = page.getByRole('region', { name: 'Muži 18–35', exact: true });
  await expect(card.locator('.admin-division-badge')).toHaveText('M18');
  // 1 of 4 active players.
  await expect(card).toContainText('Vek 18–35 · Muži · 25 %');
  const colours = await page.locator('.admin-division-badge').evaluateAll((badges) => badges.map((badge) => getComputedStyle(badge).color));
  expect(new Set(colours).size).toBeGreaterThan(1);
});

test('DIV-001 AC2: "Do veku" on the card saves the age and moves the neighbour on the same edge', async ({ page }) => {
  const data = state();
  await open(page, data);
  const input = page.getByRole('spinbutton', { name: 'Deti: Do veku' });
  await input.fill('15');
  await input.press('Enter');
  await expect(page.getByText('Vekové hranice boli uložené.')).toBeVisible();
  expect(data.sent).toEqual(
    expect.arrayContaining([
      { method: 'PATCH', path: '/divisions/deti', body: { maxAge: 15 } },
      { method: 'PATCH', path: '/divisions/m18', body: { minAge: 16 } },
      { method: 'PATCH', path: '/divisions/z18', body: { minAge: 16 } },
    ]),
  );
  expect(data.sent).toHaveLength(3);
});

test('DIV-001 AC2: an age that is not a whole number from 0 to 120 is not saved and the field goes back', async ({ page }) => {
  const data = state();
  await open(page, data);
  const input = page.getByRole('spinbutton', { name: 'Deti: Od veku' });
  await input.fill('130');
  await input.press('Enter');
  await expect(input).toHaveValue('0');
  expect(data.sent).toEqual([]);
});

test('DIV-001 AC2: an age a started neighbour holds is not saved; the notice says so and the field goes back', async ({ page }) => {
  const data = state();
  await open(page, data);
  // Ženy 18–35 shares its upper edge with nobody, but Muži 18–35's upper edge is shared with the started Muži 36+.
  const input = page.getByRole('spinbutton', { name: 'Muži 18–35: Do veku' });
  await input.fill('40');
  await input.press('Enter');
  await expect(page.getByText('Na tejto hranici je kategória, ktorá už začala. Hranicu nie je možné posunúť.')).toBeVisible();
  await expect(input).toHaveValue('35');
  expect(data.sent).toEqual([]);
});

test('DIV-003 AC1: "Zlúčiť M+Ž" on the card merges the same-range women\'s division after a confirmation', async ({ page }) => {
  const data = state();
  await open(page, data);
  await page.getByRole('region', { name: 'Muži 18–35', exact: true }).getByRole('button', { name: 'Zlúčiť M+Ž: Muži 18–35 + Ženy 18–35' }).click();
  const dialog = page.getByRole('dialog', { name: 'Zlúčiť kategórie?' });
  await dialog.getByRole('button', { name: 'Zlúčiť' }).click();
  await expect(page.getByText('Zlúčené do kategórie „Spoločná 18–35“.')).toBeVisible();
  expect(data.sent).toEqual([
    { method: 'POST', path: '/divisions/merge', body: { sourceDivisionIds: ['z18'], targetDivisionId: 'm18' } },
    { method: 'PATCH', path: '/divisions/m18', body: { minAge: 18, maxAge: 35, sexRule: 'any', name: 'Spoločná 18–35' } },
  ]);
  // Ženy 36+ has no same-range men's division in the pool: its button is off.
  const off = page.getByRole('region', { name: 'Ženy 36+', exact: true }).getByRole('button', { name: 'Zlúčiť M+Ž', exact: true });
  await expect(off).toBeDisabled();
  await expect(off).toHaveAccessibleDescription('Pre zlúčenie nebola nájdená kategória opačného pohlavia s rovnakým vekovým rozsahom.');
});

test('DIV-003 AC1: an empty division is deleted after an in-app confirmation; one with players cannot be', async ({ page }) => {
  const data = state();
  await open(page, data);
  const deti = page.getByRole('region', { name: 'Deti', exact: true });
  const bin = deti.getByRole('button', { name: 'Odstrániť kategóriu Deti' });
  await expect(bin).toBeDisabled();
  await expect(bin).toHaveAccessibleDescription('Kategóriu s hráčmi nie je možné odstrániť. Najprv ju zlúčte s inou kategóriou.');
  // The started division has no quick row at all.
  await expect(page.getByRole('region', { name: 'Muži 36+', exact: true }).locator('.admin-division-quick')).toHaveCount(0);

  await page.getByRole('button', { name: 'Odstrániť kategóriu Ženy 36+' }).click();
  const dialog = page.getByRole('dialog', { name: 'Odstrániť kategóriu?' });
  await expect(dialog).toContainText('Kategória „Ženy 36+“ sa odstráni. Nie sú v nej žiadni hráči.');
  await expect(dialog.getByRole('button', { name: 'Zrušiť' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Odstrániť' }).click();
  await expect(page.getByText('Kategória „Ženy 36+“ bola odstránená.')).toBeVisible();
  expect(data.sent).toEqual([{ method: 'DELETE', path: '/divisions/z36', body: null }]);
  await expect(page.getByRole('region', { name: 'Ženy 36+', exact: true })).toHaveCount(0);
});

test('DIV-003 AC1 (#1211): an off quick action shows why in a small bubble on hover, focus and tap, and never on an on one', async ({ page }) => {
  const data = state();
  await open(page, data);
  const reason = 'Pre zlúčenie nebola nájdená kategória opačného pohlavia s rovnakým vekovým rozsahom.';
  const women = page.getByRole('region', { name: 'Ženy 36+', exact: true });
  const off = women.getByRole('button', { name: 'Zlúčiť M+Ž', exact: true });
  const bubble = women.getByRole('tooltip').filter({ hasText: reason });
  await expect(bubble).toBeHidden();
  await off.hover();
  await expect(bubble).toBeVisible();
  // The bubble stays within the phone's width.
  const box = await bubble.boundingBox();
  const width = page.viewportSize()?.width ?? 0;
  expect(box !== null && box.x >= 0 && box.x + box.width <= width).toBe(true);
  // Escape hides it while the pointer stays, with focus elsewhere (WCAG 1.4.13).
  await expect(off).not.toBeFocused();
  await page.keyboard.press('Escape');
  await expect(bubble).toBeHidden();
  // Keyboard focus alone shows the delete's reason.
  await page.mouse.move(0, 0);
  const deti = page.getByRole('region', { name: 'Deti', exact: true });
  await deti.getByRole('button', { name: 'Odstrániť kategóriu Deti' }).focus();
  await expect(deti.getByRole('tooltip')).toBeVisible();
  await expect(deti.getByRole('tooltip')).toHaveText('Kategóriu s hráčmi nie je možné odstrániť. Najprv ju zlúčte s inou kategóriou.');
  // A tap (a click on a phone) opens it too, and a tap elsewhere closes it.
  await page.mouse.move(0, 0);
  await deti.getByRole('button', { name: 'Odstrániť kategóriu Deti' }).blur();
  // force: Playwright treats an aria-disabled button as not clickable; a person's tap still reaches it.
  await off.click({ force: true });
  await expect(bubble).toBeVisible();
  await page.getByRole('region', { name: 'Ženy 36+', exact: true }).getByRole('heading').click();
  await expect(bubble).toBeHidden();
  expect(data.sent).toEqual([]);
  // On buttons that work there is no bubble at all.
  await expect(women.getByRole('button', { name: 'Odstrániť kategóriu Ženy 36+' })).not.toHaveAttribute('aria-disabled');
  await expect(women.locator('[role="tooltip"]')).toHaveCount(1);
  const merge = page.getByRole('region', { name: 'Muži 18–35', exact: true }).getByRole('button', { name: 'Zlúčiť M+Ž: Muži 18–35 + Ženy 18–35' });
  await expect(merge).not.toHaveAttribute('aria-disabled');
  await expect(merge).not.toHaveAttribute('aria-describedby');
});
