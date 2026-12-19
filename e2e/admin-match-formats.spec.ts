import { expect as baseExpect, test, type Locator, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

// Synthetic data only: a made-up tournament and two made-up divisions.
interface State {
  settings: { matchFormats?: { group?: number; playoffRows?: Record<string, number>; playoffRounds?: Record<string, number> } };
  version: string;
  divisions: Array<{ id: string; name: string; stage: string; bestOfOverrides: Record<string, unknown> }>;
}

function freshState(): State {
  return {
    settings: { matchFormats: { group: 3, playoffRows: { final: 5 } } },
    version: 'v1',
    divisions: [
      { id: 'd-deti', name: 'Deti', stage: 'pool', bestOfOverrides: { group: 5, playoffRows: { semiFinal: 7 } } },
      { id: 'd-zeny', name: 'Ženy', stage: 'group_stage', bestOfOverrides: {} },
    ],
  };
}

// Better Auth session and the admin setup endpoints answer from `state`, the way the server does (DIV-010, ADM-002).
async function fakeAdmin(page: Page, state: State) {
  await page.route('**/api/auth/get-session', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ session: { id: 's' }, user: { id: 'u', name: 'Správca Test' } }) }),
  );
  await page.route('**/api/public/tournament', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] }) }),
  );
  await page.route('**/api/admin/t/*/players**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"players":[]}' }));
  await page.route('**/api/admin/t/*/players/duplicates', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"pairs":[]}' }));
  // ADM-002 item 2: the start and complete answers. These specs never press them, so a refusal is the answer if they are asked.
  await page.route('**/api/admin/t/*/tournament/*', (route) =>
    route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: 'INVALID_STATE', field: 'status' }) }),
  );
  await page.route('**/api/admin/t/*/tournament', async (route) => {
    const req = route.request();
    const json = (status: number, payload: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
    const view = { name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', status: 'Draft', refereePinSet: true, settings: state.settings, version: state.version };
    if (req.method() === 'GET') return json(200, view);
    const body = req.postDataJSON() as { settings?: { matchFormats?: { group?: number; playoffRows?: Record<string, number> } }; expectedVersion?: string };
    if (body.expectedVersion !== state.version) return json(409, { code: 'STALE_VERSION' });
    const incoming = body.settings?.matchFormats ?? {};
    const rows = { ...(state.settings.matchFormats?.playoffRows ?? {}), ...(incoming.playoffRows ?? {}) };
    state.settings = { ...state.settings, matchFormats: { ...state.settings.matchFormats, ...incoming, playoffRows: rows } };
    state.version = `v${Number(state.version.slice(1)) + 1}`;
    return json(200, { name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', status: 'Draft', refereePinSet: true, settings: state.settings, version: state.version });
  });
  await page.route(/\/api\/admin\/t\/[^/]+\/divisions\/?$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(state.divisions) }));
  await page.route(/\/api\/admin\/t\/[^/]+\/divisions\/[^/]+$/, async (route) => {
    const req = route.request();
    const id = new URL(req.url()).pathname.split('/').pop()!;
    const found = state.divisions.find((d) => d.id === id);
    if (!found) return route.fulfill({ status: 404, contentType: 'application/json', body: '{"code":"NOT_FOUND"}' });
    if (found.stage !== 'pool') return route.fulfill({ status: 409, contentType: 'application/json', body: '{"code":"MATCH_LOCKED"}' });
    const body = req.postDataJSON() as { bestOfOverrides: string };
    found.bestOfOverrides = JSON.parse(body.bestOfOverrides) as Record<string, unknown>;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(found) });
  });
}

const ROWS = ['Skupinová fáza', 'Predkolo', '1/32 a 1/64 finále', 'Osemfinále a šestnásťfinále', 'Semifinále a štvrťfinále', 'Finále a zápas o 3. miesto'];
/** The checkpoint selected in a row: the pressed button whose name starts with the row. */
const selected = (scope: Locator, row: string) => scope.locator(`button[aria-pressed="true"][aria-label^="${row}: "]`);
/** A checkpoint by its row and column, as a screen reader names it. */
const pick = (scope: Locator, row: string, column: string) => scope.getByRole('button', { name: `${row}: ${column}`, exact: true });
const panelOf = (page: Page) => page.getByRole('region', { name: 'Počet setov v zápasoch' });

test('DIV-010 AC1: the admin picks checkpoints in the table for the group stage and a playoff row; the saved values show again after reload', async ({ page }) => {
  const state = freshState();
  await fakeAdmin(page, state);
  await page.goto('/admin/t/t1/setup');
  const panel = panelOf(page);
  await expect(panel.getByRole('heading', { name: 'Počet setov v zápasoch' })).toBeVisible();
  await expect(panel.getByRole('rowheader')).toHaveText(ROWS);
  await expect(panel.getByRole('columnheader')).toHaveText(['Fáza', 'Najlepší z 3', 'Najlepší z 5', 'Najlepší zo 7']);
  await expect(selected(panel, 'Finále a zápas o 3. miesto')).toHaveAttribute('aria-label', 'Finále a zápas o 3. miesto: Najlepší z 5');
  await pick(panel, 'Skupinová fáza', 'Najlepší z 5').click();
  await pick(panel, 'Semifinále a štvrťfinále', 'Najlepší zo 7').click();
  await page.getByRole('button', { name: 'Uložiť formát zápasov' }).click();
  await expect(page.getByText('Formát zápasov je uložený. Platí pre zápasy, ktoré ešte nevznikli.')).toBeVisible();
  expect(state.settings.matchFormats).toEqual({ group: 5, playoffRows: { final: 5, semiFinal: 7 } });
  await page.reload();
  await expect(selected(panelOf(page), 'Skupinová fáza')).toHaveAttribute('aria-label', 'Skupinová fáza: Najlepší z 5');
  await expect(selected(panelOf(page), 'Semifinále a štvrťfinále')).toHaveAttribute('aria-label', 'Semifinále a štvrťfinále: Najlepší zo 7');
});

test('DIV-010 AC1 and ADM-002 AC5: the table fits the screen with 44 px checkpoints, the text stands 10 px lower and the save button is centred', async ({ page }) => {
  await fakeAdmin(page, freshState());
  await page.goto('/admin/t/t1/setup');
  const panel = panelOf(page);
  const save = panel.getByRole('button', { name: 'Uložiť formát zápasov' });
  await expect(save).toBeVisible();
  const panelBox = (await panel.boundingBox())!;
  const saveBox = (await save.boundingBox())!;
  const panelPadding = await panel.evaluate((el) => {
    const style = getComputedStyle(el);
    return { left: parseFloat(style.paddingLeft), right: parseFloat(style.paddingRight) };
  });
  const innerCentre = panelBox.x + panelPadding.left + (panelBox.width - panelPadding.left - panelPadding.right) / 2;
  expect(Math.abs(saveBox.x + saveBox.width / 2 - innerCentre)).toBeLessThanOrEqual(1);
  // ADM-002 item 5: 10 px more than the console's usual gap under a panel heading (the division panel keeps the usual gap).
  const gap = (region: Locator) =>
    region.evaluate((el) => {
      const heading = el.querySelector('.admin-panel-heading')!.getBoundingClientRect();
      const text = el.querySelector('.admin-panel-heading + .admin-field-hint')!;
      const range = document.createRange();
      range.selectNodeContents(text);
      return range.getBoundingClientRect().top - heading.bottom;
    });
  const usual = await gap(page.getByRole('region', { name: 'Formát zápasov v kategóriách' }));
  expect(Math.round(await gap(panel)) - Math.round(usual)).toBe(10);
  for (const button of await panel.locator('.admin-best-of-pick').all()) {
    await button.scrollIntoViewIfNeeded();
    const box = (await button.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x + box.width).toBeLessThanOrEqual(panelBox.x + panelBox.width + 0.5);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('DIV-010 AC2: a division keeps its other overrides, and "Ako turnaj" removes only the row it names', async ({ page }) => {
  const state = freshState();
  await fakeAdmin(page, state);
  await page.goto('/admin/t/t1/setup');
  await page.getByRole('button', { name: 'Upraviť formát Deti' }).click();
  const editor = page.getByRole('form', { name: /Deti/ });
  await expect(editor.getByRole('columnheader')).toHaveText(['Fáza', 'Najlepší z 3', 'Najlepší z 5', 'Najlepší zo 7', 'Ako turnaj']);
  await expect(selected(editor, 'Semifinále a štvrťfinále')).toHaveAttribute('aria-label', 'Semifinále a štvrťfinále: Najlepší zo 7');
  await expect(selected(editor, 'Finále a zápas o 3. miesto')).toHaveAttribute('aria-label', 'Finále a zápas o 3. miesto: Ako v turnaji (Najlepší z 5)');
  await pick(editor, 'Semifinále a štvrťfinále', 'Ako v turnaji (Najlepší z 3)').click();
  await page.getByRole('button', { name: 'Uložiť formát kategórie' }).click();
  await expect(page.getByText('Formát kategórie Deti je uložený.')).toBeVisible();
  expect(state.divisions[0].bestOfOverrides).toEqual({ group: 5 });
  await expect(page.getByText('Kategória už začala, preto sa jej formát zápasov nedá zmeniť.')).toHaveCount(1);
});
