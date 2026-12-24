import { expect as baseExpect, test, type Locator, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

/**
 * #1116: a division's rules pop-up (DIV-005 AC1 group sizing, DIV-010 AC2 the division's own best-of). The admin API is
 * faked with the server's shapes (see admin-division-rules.spec.ts); the fake stores what a PATCH sends the way the
 * server does (`groupCount: null` clears the count, `bestOfOverrides` arrives as JSON text and replaces the whole), so
 * reopening the pop-up shows what was stored, not what the form still remembers. Synthetic data only.
 */

interface Division {
  id: string;
  tournamentId: string;
  name: string;
  minAge: number;
  maxAge: number;
  sexRule: 'any' | 'male' | 'female';
  stage: string;
  groupSize: number;
  groupCount: number | null;
  qualifiersCount: number;
  bracketMode: string;
  tieDecider: string;
  bestOfOverrides: Record<string, unknown>;
  startTime: null;
  oneGroupPlayoff: null;
}

interface Fake {
  division: Division;
  patches: Array<Record<string, unknown>>;
}

function freshFake(overrides: Partial<Division> = {}): Fake {
  return {
    division: {
      id: 'd-deti',
      tournamentId: 't1',
      name: 'Deti',
      minAge: 0,
      maxAge: 17,
      sexRule: 'any',
      stage: 'pool',
      groupSize: 4,
      groupCount: null,
      qualifiersCount: 2,
      bracketMode: 'byes',
      tieDecider: 'head_to_head',
      // Another stored override that a group best-of change must keep.
      bestOfOverrides: { playoffRows: { final: 7 } },
      startTime: null,
      oneGroupPlayoff: null,
      ...overrides,
    },
    patches: [],
  };
}

async function fakeAdmin(page: Page, fake: Fake, playerCount = 14) {
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api/auth/get-session', (route) => route.fulfill(json({ session: { id: 's' }, user: { id: 'u', name: 'Správca Test' } })));
  await page.route('**/api/public/tournament', (route) => route.fulfill(json({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] })));
  await page.route('**/api/admin/t/*/players**', (route) =>
    route.fulfill(json({ players: Array.from({ length: playerCount }, (_, i) => ({ id: `p${i}`, divisionId: fake.division.id, status: 'active', arrivedAt: '2026-12-29T07:30:00.000Z' })) })),
  );
  // The tournament's best-of: group stage 3 (the "as the tournament" value the pop-up names).
  await page.route('**/api/admin/t/*/tournament', (route) =>
    route.fulfill(json({ id: 't1', name: 'Rally Open', status: 'Draft', refereePinSet: false, settings: { matchFormats: { group: 3 } }, version: '1', venue: 'Bratislava', date: '2026-12-29' })),
  );
  await page.route('**/api/admin/t/*/divisions**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (req.method() === 'GET' && path.endsWith('/divisions')) return route.fulfill(json([fake.division]));
    if (req.method() !== 'PATCH' || !path.endsWith(`/divisions/${fake.division.id}`)) return route.fulfill(json({ code: 'NOT_FOUND' }, 404));
    const body = req.postDataJSON() as Record<string, unknown>;
    fake.patches.push(body);
    // The server's limits (updateDivisionSchema): groupSize >= 2, groupCount >= 1 or null.
    if (body.groupSize !== undefined && !(Number.isInteger(body.groupSize) && (body.groupSize as number) >= 2)) return route.fulfill(json({ code: 'VALIDATION_ERROR', field: 'groupSize' }, 400));
    if (body.groupCount !== undefined && body.groupCount !== null && !(Number.isInteger(body.groupCount) && (body.groupCount as number) >= 1)) return route.fulfill(json({ code: 'VALIDATION_ERROR', field: 'groupCount' }, 400));
    if (body.groupSize !== undefined) fake.division.groupSize = body.groupSize as number;
    if (body.groupCount !== undefined) fake.division.groupCount = body.groupCount as number | null;
    if (typeof body.bestOfOverrides === 'string') fake.division.bestOfOverrides = JSON.parse(body.bestOfOverrides);
    return route.fulfill(json(fake.division));
  });
}

async function openRules(page: Page) {
  await page.getByRole('region', { name: 'Deti', exact: true }).getByRole('button', { name: 'Upraviť pravidlá' }).click();
  const dialog = page.getByRole('dialog', { name: 'Deti' });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function save(page: Page) {
  await page.getByRole('dialog', { name: 'Deti' }).getByRole('button', { name: 'Uložiť pravidlá' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Pravidlá kategórie boli uložené.' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Deti' })).toHaveCount(0);
}

/** The checkpoint selected in a row of the pop-up's match format table (DIV-010 item 2): its accessible name. */
const selected = (scope: Locator, row: string) => scope.locator(`button[aria-pressed="true"][aria-label^="${row}: "]`);
/** A checkpoint of the table by its row and column, as a screen reader names it. */
const pick = (scope: Locator, row: string, column: string) => scope.getByRole('button', { name: `${row}: ${column}`, exact: true });
const INHERIT = 'Ako v turnaji (Najlepší z 3)';

test('DIV-010 AC2: the admin changes the group best-of in the pop-up, saves, and the reopened pop-up shows it; the other override is kept', async ({ page }) => {
  const fake = freshFake();
  await fakeAdmin(page, fake);
  await page.goto('/admin/t/t1/divisions');
  let dialog = await openRules(page);
  // Untouched: the group stage follows the tournament (3), round 3 shows the division's own 7.
  await expect(selected(dialog, 'Skupinová fáza')).toHaveAttribute('aria-label', `Skupinová fáza: ${INHERIT}`);
  await expect(dialog.getByRole('columnheader', { name: 'Ako turnaj' })).toHaveCount(2); // the group table and the playoff table
  await expect(selected(dialog, 'Finále a zápas o 3. miesto')).toHaveAttribute('aria-label', 'Finále a zápas o 3. miesto: Najlepší zo 7');

  await pick(dialog, 'Skupinová fáza', 'Najlepší z 5').click();
  await save(page);

  expect(fake.patches).toHaveLength(1);
  expect(Object.keys(fake.patches[0])).toEqual(['bestOfOverrides']);
  expect(JSON.parse(fake.patches[0].bestOfOverrides as string)).toEqual({ group: 5, playoffRows: { final: 7 } });

  dialog = await openRules(page);
  await expect(selected(dialog, 'Skupinová fáza')).toHaveAttribute('aria-label', 'Skupinová fáza: Najlepší z 5');
  await expect(selected(dialog, 'Finále a zápas o 3. miesto')).toHaveAttribute('aria-label', 'Finále a zápas o 3. miesto: Najlepší zo 7');
});

test('DIV-005 AC1: the admin switches to a group count, the preview follows RUL-005, and the reopened pop-up keeps the count', async ({ page }) => {
  const fake = freshFake();
  await fakeAdmin(page, fake);
  await page.goto('/admin/t/t1/divisions');
  let dialog = await openRules(page);
  // 14 active players at the target size 4: four groups, 18 group matches.
  await expect(dialog.getByRole('button', { name: 'Automaticky' })).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByLabel('Cieľová veľkosť')).toHaveValue('4');
  await expect(dialog.getByText('4 · 4 · 3 · 3')).toBeVisible();

  await dialog.getByRole('button', { name: 'Počet skupín' }).click();
  await expect(dialog.getByRole('button', { name: 'Počet skupín' })).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByLabel('Presný počet skupín').fill('3');
  await expect(dialog.getByText('5 · 5 · 4')).toBeVisible();
  await expect(dialog.getByText('26', { exact: true })).toBeVisible();
  await save(page);

  expect(fake.patches).toEqual([{ groupCount: 3 }]);

  dialog = await openRules(page);
  await expect(dialog.getByRole('button', { name: 'Počet skupín' })).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByLabel('Presný počet skupín')).toHaveValue('3');
  await expect(dialog.getByText('5 · 5 · 4')).toBeVisible();
});

test('DIV-005 AC1 and DIV-010 AC2: one save changes the group best-of and switches to a group count; both stay after reopening', async ({ page }) => {
  const fake = freshFake();
  await fakeAdmin(page, fake);
  await page.goto('/admin/t/t1/divisions');
  let dialog = await openRules(page);
  await pick(dialog, 'Skupinová fáza', 'Najlepší zo 7').click();
  await dialog.getByRole('button', { name: 'Počet skupín' }).click();
  await dialog.getByLabel('Presný počet skupín').fill('2');
  await expect(dialog.getByText('7 · 7')).toBeVisible();
  await save(page);

  expect(fake.patches).toHaveLength(1);
  expect(fake.patches[0].groupCount).toBe(2);
  expect(fake.patches[0].groupSize).toBeUndefined();
  expect(JSON.parse(fake.patches[0].bestOfOverrides as string)).toEqual({ group: 7, playoffRows: { final: 7 } });

  dialog = await openRules(page);
  await expect(selected(dialog, 'Skupinová fáza')).toHaveAttribute('aria-label', 'Skupinová fáza: Najlepší zo 7');
  await expect(dialog.getByLabel('Presný počet skupín')).toHaveValue('2');
});

test('DIV-005 AC1: switching back from a group count to the target size sends groupCount null and the reopened pop-up sizes by target', async ({ page }) => {
  const fake = freshFake({ groupCount: 3 });
  await fakeAdmin(page, fake);
  await page.goto('/admin/t/t1/divisions');
  let dialog = await openRules(page);
  await expect(dialog.getByRole('button', { name: 'Počet skupín' })).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByLabel('Presný počet skupín')).toHaveValue('3');

  await dialog.getByRole('button', { name: 'Automaticky' }).click();
  await dialog.getByLabel('Cieľová veľkosť').fill('5');
  // 14 / 5 rounds to 3 groups.
  await expect(dialog.getByText('5 · 5 · 4')).toBeVisible();
  await save(page);

  expect(fake.patches).toEqual([{ groupSize: 5, groupCount: null }]);
  expect(fake.division.groupCount).toBeNull();

  dialog = await openRules(page);
  await expect(dialog.getByRole('button', { name: 'Automaticky' })).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByLabel('Cieľová veľkosť')).toHaveValue('5');
});

test('DIV-005 AC1: a group count one over the limit (25) or a target size under 2 is refused at the field and nothing is sent', async ({ page }) => {
  const fake = freshFake();
  await fakeAdmin(page, fake);
  await page.goto('/admin/t/t1/divisions');
  const dialog = await openRules(page);

  await dialog.getByLabel('Cieľová veľkosť').fill('1');
  await dialog.getByRole('button', { name: 'Uložiť pravidlá' }).click();
  await expect(dialog.getByRole('alert').filter({ hasText: 'Zadajte celé číslo od 2 do 16.' })).toBeVisible();
  await expect(dialog.getByLabel('Cieľová veľkosť')).toHaveAttribute('aria-invalid', 'true');

  await dialog.getByRole('button', { name: 'Počet skupín' }).click();
  await dialog.getByLabel('Presný počet skupín').fill('25');
  await dialog.getByRole('button', { name: 'Uložiť pravidlá' }).click();
  await expect(dialog.getByRole('alert').filter({ hasText: 'Zadajte celé číslo od 1 do 24.' })).toBeVisible();
  await expect(dialog.getByLabel('Presný počet skupín')).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog).toBeVisible();

  // Exactly at the limit is accepted.
  await dialog.getByLabel('Presný počet skupín').fill('24');
  await dialog.getByRole('button', { name: 'Uložiť pravidlá' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Pravidlá kategórie boli uložené.' })).toBeVisible();
  expect(fake.patches).toEqual([{ groupCount: 24 }]);
});

test('DIV-010 AC2: choosing "Ako turnaj" for a row removes only that override, and the reopened pop-up shows it inherited', async ({ page }) => {
  const fake = freshFake({ bestOfOverrides: { group: 5, playoffRows: { final: 7 } } });
  await fakeAdmin(page, fake);
  await page.goto('/admin/t/t1/divisions');
  let dialog = await openRules(page);
  await pick(dialog, 'Finále a zápas o 3. miesto', INHERIT).click();
  await save(page);

  expect(JSON.parse(fake.patches[0].bestOfOverrides as string)).toEqual({ group: 5 });

  dialog = await openRules(page);
  await expect(selected(dialog, 'Finále a zápas o 3. miesto')).toHaveAttribute('aria-label', `Finále a zápas o 3. miesto: ${INHERIT}`);
  await expect(selected(dialog, 'Skupinová fáza')).toHaveAttribute('aria-label', 'Skupinová fáza: Najlepší z 5');
});

test('DIV-005 AC1: closing the pop-up without saving sends nothing and the reopened pop-up shows the stored values', async ({ page }) => {
  const fake = freshFake();
  await fakeAdmin(page, fake);
  await page.goto('/admin/t/t1/divisions');
  let dialog = await openRules(page);
  await pick(dialog, 'Skupinová fáza', 'Najlepší zo 7').click();
  await dialog.getByRole('button', { name: 'Počet skupín' }).click();
  await dialog.getByRole('button', { name: 'Zrušiť', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Deti' })).toHaveCount(0);
  expect(fake.patches).toEqual([]);

  dialog = await openRules(page);
  await expect(selected(dialog, 'Skupinová fáza')).toHaveAttribute('aria-label', `Skupinová fáza: ${INHERIT}`);
  await expect(dialog.getByRole('button', { name: 'Automaticky' })).toHaveAttribute('aria-pressed', 'true');
});

test('DIV-005 AC1 and DIV-010 AC2: the pop-up controls are at least 44 px and the screen does not scroll sideways', async ({ page }) => {
  const fake = freshFake();
  await fakeAdmin(page, fake);
  await page.goto('/admin/t/t1/divisions');
  const dialog = await openRules(page);
  const controls = [
    dialog.getByRole('button', { name: 'Automaticky' }),
    dialog.getByRole('button', { name: 'Počet skupín' }),
    dialog.getByLabel('Cieľová veľkosť'),
    pick(dialog, 'Skupinová fáza', INHERIT),
    pick(dialog, 'Finále a zápas o 3. miesto', 'Najlepší zo 7'),
    pick(dialog, '1/32 a 1/64 finále', 'Najlepší z 3'),
    dialog.getByRole('button', { name: 'Uložiť pravidlá' }),
    dialog.getByRole('button', { name: 'Zrušiť', exact: true }),
  ];
  for (const control of controls) {
    const box = await control.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  // DIV-010 Default (phone): every checkpoint of the playoff table is a tap target of at least 44 px and stays inside the pop-up.
  const dialogBox = (await dialog.boundingBox())!;
  for (const button of await dialog.locator('.admin-best-of-pick').all()) {
    await button.scrollIntoViewIfNeeded();
    const box = (await button.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.x).toBeGreaterThanOrEqual(dialogBox.x - 0.5);
    expect(box.x + box.width).toBeLessThanOrEqual(dialogBox.x + dialogBox.width + 0.5);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('DIV-005 AC5: at 390 px and on a desktop the one-group playoff switch is reached and set by keyboard, and named for a screen reader', async ({ page }) => {
  const fake = freshFake();
  await fakeAdmin(page, fake, 5);
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
    await page.setViewportSize(viewport);
    await page.goto('/admin/t/t1/divisions');
    const dialog = await openRules(page);
    const playoff = dialog.getByRole('switch', { name: 'Play-off aj pri jednej skupine' });
    await expect(playoff).not.toBeChecked();
    await expect(playoff).toHaveAccessibleDescription(/Play-off sa nehrá/);
    await playoff.focus();
    await page.keyboard.press('Space');
    await expect(playoff).toBeChecked();
    await expect(playoff).toHaveAccessibleDescription('Po skupine sa bude hrať play-off.');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `sideways scroll at ${viewport.width}px`).toBeLessThanOrEqual(0);
    await dialog.getByRole('button', { name: 'Zavrieť' }).click();
  }
  const dialog = await openRules(page);
  await dialog.getByRole('switch', { name: 'Play-off aj pri jednej skupine' }).press('Space');
  await save(page);
  expect(fake.patches).toEqual([{ oneGroupPlayoff: 'on' }]);
});
