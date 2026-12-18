import { expect as baseExpect, test, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

// TAB-006 AC3 and SCO-004 AC3 at phone size (the phone-webkit project, 390 x 844): the admin takes over the match in
// play from its card on the control-room board. The answers are fakes at the real paths (GET /api/admin/tables/board,
// POST /api/admin/matches/:id/takeover); the real server is covered by Vitest. Synthetic names only (docs/05-slovak.md).

function board(version: number) {
  return {
    tables: [
      {
        id: 't1',
        label: '1',
        status: 'in_play',
        seq: 10,
        current: {
          matchId: 'm1',
          status: 'in_play',
          playerA: 'Jozef Horváth',
          playerB: 'Mária Kováčová',
          bestOf: 3,
          sets: [1, 0],
          points: [4, 2],
          setIndex: 1,
          server: 'A',
          timeoutEndsAt: null,
          version,
        },
        queue: [],
      },
      { id: 't2', label: '2', status: 'free', seq: 1, current: null, queue: [] },
    ],
  };
}

async function fakeAdmin(page: Page, state: { version: number; sent: { body: unknown; requestId: string | null }[] }) {
  // Anything else under /api answers empty, so the board never waits on a server that is not running.
  await page.route('**/api/**', (route) => route.fulfill({ status: 404, contentType: 'application/json', body: '{"code":"NOT_FOUND"}' }));
  await page.route('**/api/auth/get-session', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ session: { id: 's' }, user: { id: 'u', name: 'Správca Test' } }) }),
  );
  // The console frame names the chosen tournament from its setup read; a 404 there would show "not found" (ADM-011 item 4).
  await page.route('**/api/admin/t/*/tournament', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', status: 'Running', refereePinSet: true, settings: {}, version: 'v1' }) }),
  );
  await page.route('**/api/admin/t/*/flags', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"flags":[]}' }));
  await page.route('**/api/admin/t/*/tables/board', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(board(state.version)) }),
  );
  await page.route('**/api/admin/t/*/matches/m1/takeover', async (route) => {
    const req = route.request();
    state.sent.push({ body: req.postDataJSON(), requestId: (await req.allHeaders())['x-request-id'] ?? null });
    state.version += 1;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ takeover: { version: state.version, match: { id: 'm1', version: state.version, locked: true } } }),
    });
  });
}

test('TAB-006 AC3 & SCO-004 AC3: the admin takes over the match in play from its card after a confirmation, at phone size', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone-webkit', 'phone size only');
  const state = { version: 3, sent: [] as { body: unknown; requestId: string | null }[] };
  await fakeAdmin(page, state);
  await page.goto('/admin/t/t1/control');

  const card = page.getByRole('listitem', { name: 'Stôl 1' });
  await expect(card.getByText('Jozef Horváth')).toBeVisible();
  await expect(page.getByRole('listitem', { name: 'Stôl 2' }).getByRole('button', { name: 'Prevziať zápas' })).toHaveCount(0);

  const open = card.getByRole('button', { name: 'Prevziať zápas', exact: true });
  await expect(open).toBeVisible();
  expect((await open.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);

  // Zrušiť is the safe default and sends nothing.
  await open.click();
  let dialog = page.getByRole('dialog', { name: 'Prevziať zápas na stole 1?' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Zrušiť' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Zrušiť' }).click();
  await expect(dialog).toHaveCount(0);
  expect(state.sent).toHaveLength(0);

  await open.click();
  dialog = page.getByRole('dialog', { name: 'Prevziať zápas na stole 1?' });
  await expect(dialog.getByText('Telefón, ktorý zápas zapisuje, sa zastaví a jeho ďalší dotyk sa odmietne.')).toBeVisible();
  const confirm = dialog.getByRole('button', { name: 'Prevziať zápas', exact: true });
  expect((await confirm.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await confirm.click();
  await expect(dialog).toHaveCount(0);

  expect(state.sent).toHaveLength(1);
  expect(state.sent[0].body).toEqual({ version: 3, deviceId: expect.stringMatching(/^console-/) });
  expect(state.sent[0].requestId).toBeTruthy();
  // No horizontal scroll at phone width.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});
