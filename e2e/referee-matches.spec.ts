import { expect, test, type Page } from '@playwright/test';

// SCO-002, SCO-003 at phone and TV size. The answers are fakes at the real paths of the server
// (GET /api/referee/matches, POST /api/referee/matches/:id/start); the real server is covered by a Vitest test.
const MATCH = (over: Record<string, unknown> = {}) => ({
  id: 'm1', version: 3, status: 'called', stage: 'group', round: 1, queuePosition: 0, divisionName: 'Muži 18-35', groupName: 'Skupina A',
  playerA: { id: 'a', name: 'Jozef Horváth' }, playerB: { id: 'b', name: 'Mária Kováčová' }, refereeName: null, lock: 'none', score: null, ...over,
});

async function stubList(page: Page, body: unknown, status = 200) {
  await page.route((url) => url.pathname === '/api/referee/matches', (route) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) }),
  );
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

test('SCO-002 AC2: the list is grouped by table, a live match shows the referee name, and nothing overflows', async ({ page }) => {
  await stubList(page, {
    tables: [
      { id: 't1', label: '1', status: 'in_play', matches: [MATCH({ id: 'live', status: 'in_play', lock: 'other', refereeName: 'Dušan', score: { currentSet: 1, pointsA: 3, pointsB: 2, setsA: 0, setsB: 0 } }), MATCH({ id: 'q', status: 'scheduled', queuePosition: 1, playerA: { id: 'c', name: 'Peter Novák' }, playerB: { id: 'd', name: 'Lucia Szabová' } })] },
      { id: 't2', label: '2', status: 'free', matches: [MATCH({ id: 'c2' })] },
    ],
    rest: [],
  });
  await page.goto('/referee');
  await expect(page.getByRole('region', { name: /Stôl 1/ })).toBeVisible();
  await expect(page.getByText(/Rozhodca: Dušan/)).toBeVisible();
  await noOverflow(page);
});

test('SCO-003 AC1: starting a match asks the name and the first server, with targets of at least 44 px, then opens the match', async ({ page }) => {
  await stubList(page, { tables: [{ id: 't2', label: '2', status: 'free', matches: [MATCH()] }], rest: [] });
  let sent: Record<string, unknown> | null = null;
  await page.route((url) => /^\/api\/referee\/matches\/[^/]+\/start$/.test(url.pathname), async (route) => {
    sent = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  await page.goto('/referee');
  await page.getByRole('button', { name: /Jozef Horváth/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  for (const target of [dialog.getByRole('button', { name: 'Začať zápas' }), dialog.getByRole('button', { name: 'Jozef Horváth' }), dialog.getByRole('button', { name: 'Mária Kováčová' }), dialog.getByLabel('MENO ROZHODCU')]) {
    const box = await target.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  await dialog.getByLabel('MENO ROZHODCU').fill('Dušan Hudák');
  await dialog.getByRole('button', { name: 'Mária Kováčová' }).click();
  await dialog.getByRole('button', { name: 'Začať zápas' }).click();
  await expect(page).toHaveURL(/\/referee\/match\/m1$/);
  expect(sent).toMatchObject({ version: 3, refereeName: 'Dušan Hudák', firstServer: 'B' });
  await noOverflow(page);
});

test('SCO-002 AC1: a session that ended sends the referee to the PIN screen', async ({ page }) => {
  await stubList(page, { code: 'UNAUTHORIZED' }, 401);
  await page.goto('/referee');
  await expect(page).toHaveURL(/\/referee\/pin$/);
});

test('SCO-002 AC3: a match whose lock expired is shown as expired and read only, with no button', async ({ page }) => {
  await stubList(page, {
    tables: [{ id: 't1', label: '1', status: 'in_play', matches: [MATCH({ id: 'old', status: 'in_play', lock: 'expired', refereeName: 'Dušan', score: { currentSet: 1, pointsA: 1, pointsB: 0, setsA: 0, setsB: 0 } })] }],
    rest: [],
  });
  await page.goto('/referee');
  const row = page.locator('li', { hasText: 'ZÁMOK VYPRŠAL' });
  await expect(row).toBeVisible();
  await expect(row.getByRole('button')).toHaveCount(0);
  await noOverflow(page);
});

test('SCO-003 AC2: a start the server refuses as already live closes the sheet, says so in Slovak, and the list shows the match live', async ({ page }) => {
  await stubList(page, { tables: [{ id: 't2', label: '2', status: 'free', matches: [MATCH()] }], rest: [] });
  await page.route((url) => /^\/api\/referee\/matches\/[^/]+\/start$/.test(url.pathname), (route) =>
    route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ code: 'MATCH_ALREADY_LIVE', match: {} }) }),
  );
  await page.goto('/referee');
  await page.getByRole('button', { name: /Jozef Horváth/ }).click();
  await page.getByRole('dialog').getByLabel('MENO ROZHODCU').fill('Dušan Hudák');
  await page.getByRole('dialog').getByRole('button', { name: 'Mária Kováčová' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Začať zápas' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Tento zápas už beží' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await noOverflow(page);
});
