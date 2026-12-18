import { expect, test, type Page } from '@playwright/test';

// SCO-010 AC2 and SCO-004 AC2 at phone size (the phone-webkit project, 390 x 844). The answers are fakes at the real paths
// (GET /api/referee/matches, POST /api/referee/matches/:id/retire and /takeover); the real server is covered by Vitest.
// Synthetic names only (docs/05-slovak.md).

const NAME_A = 'Jozef Horváth';
const NAME_B = 'Mária Kováčová';
const OTHER_REFEREE = 'Eva Mrázová';
const REFEREE = 'Dušan Hudák';

function matchFor(lock: 'own' | 'other', recorded: boolean) {
  return {
    id: 'm1',
    version: 7,
    status: recorded ? 'retired' : 'in_play',
    stage: 'group',
    round: 1,
    queuePosition: 0,
    divisionName: 'Muži 18-35',
    groupName: 'Skupina A',
    playerA: { id: 'a', name: NAME_A },
    playerB: { id: 'b', name: NAME_B },
    refereeName: lock === 'own' ? REFEREE : OTHER_REFEREE,
    lock,
    calledAt: null,
    noShowAt: null,
    bestOf: 3,
    score: { currentSet: 1, pointsA: 4, pointsB: 2, setsA: 0, setsB: 0, lastTapSeq: 12 },
  };
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

test('SCO-010 AC2: the referee records a retirement from the scoring screen: the retiring player is chosen, the winner is shown, the confirm sends it, and the list says so', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone-webkit', 'phone size only');

  let recorded = false;
  let sent: Record<string, unknown> | null = null;
  await page.route((url) => url.pathname === '/api/referee/t/e2e/matches', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        serverTime: new Date().toISOString(),
        tables: [{ id: 't1', label: '1', status: recorded ? 'free' : 'in_play', matches: recorded ? [] : [matchFor('own', false)] }],
        rest: [],
      }),
    }),
  );
  await page.route((url) => /^\/api\/referee\/t\/e2e\/matches\/[^/]+\/retire$/.test(url.pathname), async (route) => {
    sent = route.request().postDataJSON() as Record<string, unknown>;
    recorded = true;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ seq: 13, version: 8, status: 'retired', winner: 'B', sets: [0, 0] }),
    });
  });

  await page.goto('/t/e2e/referee/match/m1');
  const open = page.getByRole('button', { name: 'Zaznamenať odstúpenie', exact: true });
  await expect(open).toBeVisible();
  const box = await open.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  await open.click();

  const dialog = page.getByRole('dialog', { name: 'Zaznamenať odstúpenie', exact: true });
  await expect(dialog).toBeVisible();
  const retiring = dialog.getByRole('button', { name: NAME_A, exact: true });
  await retiring.click();
  await expect(retiring).toHaveAttribute('aria-pressed', 'true');
  await expect(dialog.getByText(`Postupuje ${NAME_B}. Body zostanú zapísané.`)).toBeVisible();

  const confirm = dialog.getByRole('button', { name: 'Potvrdiť odstúpenie', exact: true });
  const confirmBox = await confirm.boundingBox();
  expect(confirmBox?.height ?? 0).toBeGreaterThanOrEqual(44);
  await noOverflow(page);
  await confirm.click();

  await expect(page.getByRole('status').filter({ hasText: `Odstúpenie je zaznamenané. Postupuje ${NAME_B}.` })).toBeVisible();
  expect(sent).toMatchObject({ version: 7, seq: 13, retiringSide: 'A' });
  await noOverflow(page);
});

test('SCO-004 AC2: another referee takes over a match another phone holds, after the confirmation, and the scoring screen opens', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone-webkit', 'phone size only');

  let taken = false;
  let sent: Record<string, unknown> | null = null;
  await page.route((url) => url.pathname === '/api/referee/t/e2e/matches', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        serverTime: new Date().toISOString(),
        tables: [{ id: 't1', label: '1', status: 'in_play', matches: [{ ...matchFor('other', false), lock: taken ? 'own' : 'other', refereeName: taken ? REFEREE : OTHER_REFEREE }] }],
        rest: [],
      }),
    }),
  );
  await page.route((url) => /^\/api\/referee\/t\/e2e\/matches\/[^/]+\/takeover$/.test(url.pathname), async (route) => {
    sent = route.request().postDataJSON() as Record<string, unknown>;
    taken = true;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ takeover: { version: 8, match: {} } }),
    });
  });

  await page.goto('/t/e2e/referee');
  const takeOver = page.getByRole('button', { name: 'Prevziať zápas', exact: true });
  await expect(takeOver).toBeVisible();
  const box = await takeOver.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  await takeOver.click();

  const dialog = page.getByRole('dialog', { name: 'Prevziať zápas', exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('MENO ROZHODCU', { exact: true }).fill(REFEREE);
  await noOverflow(page);
  await dialog.getByRole('button', { name: 'Potvrdiť prevzatie', exact: true }).click();

  await expect(page).toHaveURL(/\/referee\/match\/m1/);
  expect(sent).toMatchObject({ version: 7, refereeName: REFEREE, confirmed: true });
  await noOverflow(page);
});

test('SCO-009 AC1, AC2: the referee starts the timeout: a full-screen countdown from the server end time shows, and the cancel ends it and returns to scoring', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone-webkit', 'phone size only');

  let running: string | null = null;
  const sent: Array<{ path: string; body: Record<string, unknown> }> = [];
  await page.route((url) => url.pathname === '/api/referee/t/e2e/matches', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        serverTime: new Date().toISOString(),
        tables: [{ id: 't1', label: '1', status: 'in_play', matches: [matchFor('own', false)] }],
        rest: [],
      }),
    }),
  );
  await page.route((url) => /^\/api\/referee\/t\/e2e\/matches\/[^/]+\/timeout\/(start|cancel)$/.test(url.pathname), async (route) => {
    const path = route.request().url().split('/').pop() ?? '';
    sent.push({ path, body: route.request().postDataJSON() as Record<string, unknown> });
    if (path === 'start') {
      running = new Date(Date.now() + 60_000).toISOString();
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ timeout: { seq: 13, timeoutEndsAt: running } }) });
      return;
    }
    running = null;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ timeout: { seq: 14, timeoutEndsAt: null } }) });
  });

  await page.goto('/t/e2e/referee/match/m1');
  const timeout = page.getByRole('button', { name: 'Oddychový čas', exact: true });
  await expect(timeout).toBeVisible();
  await timeout.click();

  const countdown = page.getByRole('dialog', { name: 'Oddychový čas', exact: true });
  await expect(countdown).toBeVisible();
  await expect(countdown.getByTestId('timeout-clock')).toHaveText(/^0[01]:[0-5]\d$/);
  const cancel = countdown.getByRole('button', { name: 'Ukončiť oddychový čas', exact: true });
  const box = await cancel.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  await noOverflow(page);

  await cancel.click();
  await expect(countdown).toBeHidden();
  await expect(page.getByRole('button', { name: 'Oddychový čas', exact: true })).toBeVisible();
  expect(sent.map((s) => s.path)).toEqual(['start', 'cancel']);
  expect(sent[0].body).toMatchObject({ version: 7, seq: 13 });
  expect(sent[1].body).toMatchObject({ version: 7, seq: 14 });
  await noOverflow(page);
});
