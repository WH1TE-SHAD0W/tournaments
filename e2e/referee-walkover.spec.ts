import { expect, test, type Page } from '@playwright/test';

// SCO-010 AC1 at phone size (the phone-webkit project, 390 x 844): from a called match's start sheet the referee chooses
// Kontumácia, picks the player who did not come, types a name and confirms. The answers are fakes at the real paths
// (GET /api/referee/matches, POST /api/referee/matches/:id/walkover); the real server is covered by Vitest. The fake keeps
// the match: once a walkover is recorded the list no longer shows it, as on the real server.

const NAME_A = 'Jozef Horváth';
const NAME_B = 'Mária Kováčová';
const REFEREE = 'Dušan Hudák';

const MATCH = {
  id: 'm1', version: 4, status: 'called', stage: 'group', round: 1, queuePosition: 0, divisionName: 'Muži 18-35', groupName: 'Skupina A',
  playerA: { id: 'a', name: NAME_A }, playerB: { id: 'b', name: NAME_B }, refereeName: null, lock: 'none', score: null,
  calledAt: '2026-12-29T10:00:00.000Z', noShowAt: '2026-12-29T10:10:00.000Z', bestOf: 3,
};

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

test('SCO-010 AC1: the referee records a walkover from the start sheet: the absent player is chosen, the name is typed, the confirm sends it, and the match leaves the list', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone-webkit', 'phone size only');

  let recorded = false;
  let sent: Record<string, unknown> | null = null;
  await page.route((url) => url.pathname === '/api/referee/t/e2e/matches', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ tables: [{ id: 't1', label: '1', status: 'free', matches: recorded ? [] : [MATCH] }], rest: [] }),
    }),
  );
  await page.route((url) => /^\/api\/referee\/t\/e2e\/matches\/[^/]+\/walkover$/.test(url.pathname), async (route) => {
    sent = route.request().postDataJSON() as Record<string, unknown>;
    recorded = true;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ walkover: { version: 5, status: 'walkover', winner: 'B', sets: [0, 2] } }),
    });
  });

  await page.goto('/t/e2e/referee');
  await page.getByRole('button', { name: new RegExp(NAME_A) }).click();

  // The start sheet offers the walkover; the sheet of the walkover opens from it.
  const kontumacia = page.getByRole('button', { name: 'Kontumácia', exact: true });
  await expect(kontumacia).toBeVisible();
  await kontumacia.click();
  const dialog = page.getByRole('dialog', { name: 'Zaznamenať kontumáciu', exact: true });
  await expect(dialog).toBeVisible();

  // The player who did not come is chosen; the other one is said to advance.
  const absent = dialog.getByRole('button', { name: NAME_A, exact: true });
  await absent.click();
  await expect(absent).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByText(`Postupuje ${NAME_B}. Body sa nezapisujú.`)).toBeVisible();

  // The referee's name is typed; the confirm is the one that sends.
  await dialog.getByLabel('MENO ROZHODCU', { exact: true }).fill(REFEREE);
  const confirm = dialog.getByRole('button', { name: 'Potvrdiť kontumáciu', exact: true });
  for (const control of [absent, confirm]) {
    const box = await control.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await noOverflow(page);
  await confirm.click();

  // The list says the walkover is recorded (a status line), the match is gone, and the request carried the version,
  // the side that advances and the name.
  await expect(page.getByRole('status').filter({ hasText: `Kontumácia je zaznamenaná. Postupuje ${NAME_B}.` })).toBeVisible();
  await expect(page.getByText(NAME_A, { exact: true })).toHaveCount(0);
  expect(sent).toMatchObject({ version: 4, winner: 'B', refereeName: REFEREE });
  await noOverflow(page);
});
