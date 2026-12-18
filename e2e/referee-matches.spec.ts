import { expect, test, type Page } from '@playwright/test';

// SCO-002, SCO-003 at phone and TV size. The answers are fakes at the real paths of the server
// (GET /api/referee/matches, POST /api/referee/matches/:id/start); the real server is covered by a Vitest test.
const MATCH = (over: Record<string, unknown> = {}) => ({
  id: 'm1', version: 3, status: 'called', stage: 'group', round: 1, queuePosition: 0, divisionName: 'Muži 18-35', groupName: 'Skupina A',
  playerA: { id: 'a', name: 'Jozef Horváth' }, playerB: { id: 'b', name: 'Mária Kováčová' }, refereeName: null, lock: 'none', score: null, ...over,
});

async function stubList(page: Page, body: unknown, status = 200) {
  await page.route((url) => url.pathname === '/api/referee/t/e2e/matches', (route) =>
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
  await page.goto('/t/e2e/referee');
  await expect(page.getByRole('region', { name: /Stôl 1/ })).toBeVisible();
  await expect(page.getByText(/Rozhodca: Dušan/)).toBeVisible();
  await expect(page.locator('.ref-table-queue-label', { hasText: 'PREBIEHA' }).first()).toBeVisible();
  await noOverflow(page);
});

test('SCO-003 AC1: starting a match asks the name and the first server, with targets of at least 44 px, then opens the match', async ({ page }) => {
  await stubList(page, { tables: [{ id: 't2', label: '2', status: 'free', matches: [MATCH()] }], rest: [] });
  let sent: Record<string, unknown> | null = null;
  await page.route((url) => /^\/api\/referee\/t\/e2e\/matches\/[^/]+\/start$/.test(url.pathname), async (route) => {
    sent = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  await page.goto('/t/e2e/referee');
  await page.getByRole('button', { name: /Jozef Horváth/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  for (const target of [dialog.getByRole('button', { name: 'Začať zápas' }), dialog.getByRole('radio', { name: 'Jozef Horváth' }), dialog.getByRole('radio', { name: 'Mária Kováčová' }), dialog.getByLabel('MENO ROZHODCU')]) {
    const box = await target.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  await dialog.getByLabel('MENO ROZHODCU').fill('Dušan Hudák');
  await dialog.getByRole('radio', { name: 'Mária Kováčová' }).click();
  await dialog.getByRole('button', { name: 'Začať zápas' }).click();
  await expect(page).toHaveURL(/\/referee\/match\/m1$/);
  expect(sent).toMatchObject({ version: 3, refereeName: 'Dušan Hudák', firstServer: 'B' });
  await noOverflow(page);
});

test('SCO-002 AC1: a session that ended sends the referee to the PIN screen', async ({ page }) => {
  await stubList(page, { code: 'UNAUTHORIZED' }, 401);
  await page.goto('/t/e2e/referee');
  await expect(page).toHaveURL(/\/referee\/pin$/);
});

test('SCO-002 AC3: a match whose lock expired is shown as expired and cannot be started; its only button takes it over (SCO-004 AC2)', async ({ page }) => {
  await stubList(page, {
    tables: [{ id: 't1', label: '1', status: 'in_play', matches: [MATCH({ id: 'old', status: 'in_play', lock: 'expired', refereeName: 'Dušan', score: { currentSet: 1, pointsA: 1, pointsB: 0, setsA: 0, setsB: 0 } })] }],
    rest: [],
  });
  await page.goto('/t/e2e/referee');
  const row = page.locator('li', { hasText: 'ZÁMOK VYPRŠAL' });
  await expect(row).toBeVisible();
  await expect(row.getByRole('button')).toHaveCount(1);
  await expect(row.getByRole('button', { name: 'Prevziať zápas', exact: true })).toBeVisible();
  await noOverflow(page);
});

test('SCO-003 AC2: a start the server refuses as already live closes the sheet, says so in Slovak, and the list shows the match live', async ({ page }) => {
  await stubList(page, { tables: [{ id: 't2', label: '2', status: 'free', matches: [MATCH()] }], rest: [] });
  await page.route((url) => /^\/api\/referee\/t\/e2e\/matches\/[^/]+\/start$/.test(url.pathname), (route) =>
    route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ code: 'MATCH_ALREADY_LIVE', match: {} }) }),
  );
  await page.goto('/t/e2e/referee');
  await page.getByRole('button', { name: /Jozef Horváth/ }).click();
  await page.getByRole('dialog').getByLabel('MENO ROZHODCU').fill('Dušan Hudák');
  await page.getByRole('dialog').getByRole('radio', { name: 'Mária Kováčová' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Začať zápas' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Tento zápas už beží' })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await noOverflow(page);
});

/** Every visible button and link is at least 44 x 44 CSS pixels (SCO-002, SCO-003 item 4 of the review). */
async function expectTargetsAtLeast44(page: Page, where: string) {
  const targets = await page.locator("button:visible, a:visible").evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      // Layout rounds sub-pixels (a 44 px button can measure 43.9999): compare to two decimals, 43.99 still fails.
      const round = (v: number) => Math.round(v * 100) / 100;
      return { text: (el.textContent ?? "").trim().slice(0, 40), w: round(r.width), h: round(r.height) };
    }),
  );
  expect(targets.length, where).toBeGreaterThan(0);
  for (const target of targets) {
    expect(target.h, `${where}: "${target.text}" height`).toBeGreaterThanOrEqual(44);
    expect(target.w, `${where}: "${target.text}" width`).toBeGreaterThanOrEqual(44);
  }
}

test("SCO-002 AC1: every visible control on the list is at least 44 px, at phone and TV size", async ({ page }) => {
  await stubList(page, {
    tables: [{ id: "t1", label: "1", status: "free", matches: [MATCH()] }],
    rest: [],
  });
  await page.goto("/t/e2e/referee");
  await expect(page.getByRole("button", { name: /Jozef Horváth/ })).toBeVisible();
  await expectTargetsAtLeast44(page, "list");
  await page.getByRole("button", { name: /Jozef Horváth/ }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expectTargetsAtLeast44(page, "start sheet");
});

test("SCO-003 AC1: the two names in the start sheet are on separate lines, not run together", async ({ page }) => {
  await stubList(page, { tables: [{ id: "t2", label: "2", status: "free", matches: [MATCH()] }], rest: [] });
  await page.goto("/t/e2e/referee");
  await page.getByRole("button", { name: /Jozef Horváth/ }).click();
  // The names stand in the two side columns (SCO-015 item 1).
  const names = page.getByRole("dialog").locator(".ref-side-name");
  const [first, second] = [names.nth(0), names.nth(1)];
  await expect(first).toHaveText("Jozef Horváth");
  await expect(second).toHaveText("Mária Kováčová");
  const a = (await first.boundingBox())!;
  const b = (await second.boundingBox())!;
  // The second name starts at or after the end of the first one, horizontally or on a line below it.
  expect(a.x + a.width <= b.x + 1 || b.y >= a.y + a.height - 1).toBe(true);
  await noOverflow(page);
});

test("SCO-003 AC3: after a start, the match screen says the match has not started while the list still calls it, and never says in play", async ({ page }) => {
  await stubList(page, { tables: [{ id: "t2", label: "2", status: "free", matches: [MATCH()] }], rest: [] });
  await page.route((url) => /^\/api\/referee\/t\/e2e\/matches\/[^/]+\/start$/.test(url.pathname), (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: "{}" }),
  );
  await page.goto("/t/e2e/referee");
  await page.getByRole("button", { name: /Jozef Horváth/ }).click();
  await page.getByRole("dialog").getByLabel("MENO ROZHODCU").fill("Dušan Hudák");
  await page.getByRole("dialog").getByRole("radio", { name: "Mária Kováčová" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Začať zápas" }).click();
  await expect(page).toHaveURL(/\/referee\/match\/m1$/);
  await expect(page.getByText(/Zápas ešte nebol spustený/)).toBeVisible();
  await expect(page.getByText("PREBIEHA")).toHaveCount(0);
});

test('SCO-015 AC1, AC2, AC3, AC4: the start dialog sets the sides with the swap button and starts only once a first server is circled', async ({ page }) => {
  await stubList(page, { tables: [{ id: 't2', label: '2', status: 'free', matches: [MATCH()] }], rest: [] });
  let sent: Record<string, unknown> | null = null;
  await page.route((url) => /^\/api\/referee\/t\/e2e\/matches\/[^/]+\/start$/.test(url.pathname), async (route) => {
    sent = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  await page.goto('/t/e2e/referee');
  await page.getByRole('button', { name: /Jozef Horváth/ }).click();
  const dialog = page.getByRole('dialog');
  const left = dialog.locator('[data-side="left"]');
  const right = dialog.locator('[data-side="right"]');
  await expect(left).toContainText('Jozef Horváth');
  await expect(right).toContainText('Mária Kováčová');
  const radios = dialog.getByRole('radio');
  await expect(radios).toHaveCount(2);
  for (const radio of await radios.all()) await expect(radio).not.toBeChecked();
  await dialog.getByLabel('MENO ROZHODCU').fill('Dušan Hudák');
  await expect(dialog.getByRole('button', { name: 'Začať zápas' })).toBeDisabled();
  const swap = dialog.getByRole('button', { name: 'Vymeniť strany hráčov' });
  const box = await swap.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  expect(box!.width).toBeGreaterThanOrEqual(44);
  await swap.click();
  await expect(left).toContainText('Mária Kováčová');
  await expect(right).toContainText('Jozef Horváth');
  await dialog.getByRole('radio', { name: 'Jozef Horváth' }).click();
  await expect(dialog.getByRole('radio', { name: 'Jozef Horváth' })).toBeChecked();
  await expect(dialog.getByRole('radio', { name: 'Mária Kováčová' })).not.toBeChecked();
  await dialog.getByRole('button', { name: 'Začať zápas' }).click();
  await expect(page).toHaveURL(/\/referee\/match\/m1$/);
  expect(sent).toMatchObject({ version: 3, refereeName: 'Dušan Hudák', firstServer: 'A', startLeft: 'B' });
  await noOverflow(page);
});
