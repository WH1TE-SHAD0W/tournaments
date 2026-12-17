import { expect, test, type Page, type Route } from '@playwright/test';

// SCO-005 AC1, AC2, AC4 and LIV-003 AC1 to AC3 at phone and TV size. The server is a fake at the real paths
// (GET /api/referee/matches, POST /api/referee/matches/:id/tap): it counts taps by sequence number and keeps the
// answer of every request id, as the real server does. The real server is covered by a Vitest test.

const LONG_NAME = 'Zuzana Balážová-Hrušovská';

const LIVE_MATCH = {
  id: 'm1',
  version: 3,
  status: 'in_play',
  stage: 'group',
  round: 1,
  queuePosition: 0,
  divisionName: 'Muži 18-35',
  groupName: 'Skupina A',
  playerA: { id: 'a', name: LONG_NAME },
  playerB: { id: 'b', name: 'Mária Kováčová' },
  refereeName: 'Dušan Hudák',
  lock: 'own',
  calledAt: null,
  noShowAt: null,
  score: { currentSet: 1, pointsA: 0, pointsB: 0, setsA: 0, setsB: 0, lastTapSeq: 0 },
};

interface FakeServer {
  points: [number, number];
  lastSeq: number;
  answers: Map<string, unknown>;
  taps: number;
}

async function stubScoring(page: Page, opts: { loseFirstAnswer?: boolean } = {}) {
  const server: FakeServer = { points: [0, 0], lastSeq: 0, answers: new Map(), taps: 0 };
  let lost = false;
  await page.route((url) => url.pathname === '/api/referee/matches', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ tables: [{ id: 't1', label: '1', status: 'in_play', matches: [LIVE_MATCH] }], rest: [] }) }),
  );
  await page.route((url) => /^\/api\/referee\/matches\/[^/]+\/tap$/.test(url.pathname), async (route: Route) => {
    const requestId = (await route.request().headerValue('x-request-id')) ?? '';
    const body = route.request().postDataJSON() as { seq: number; player: 'A' | 'B' };
    server.taps += 1;
    const stored = server.answers.get(requestId);
    if (!stored) {
      if (body.seq !== server.lastSeq + 1) {
        const conflict = { code: 'CONFLICT', match: { version: 3, live: { currentSet: 1, pointsA: server.points[0], pointsB: server.points[1], lastTapSeq: server.lastSeq }, games: [] } };
        await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify(conflict) });
        return;
      }
      server.lastSeq = body.seq;
      server.points[body.player === 'A' ? 0 : 1] += 1;
      server.answers.set(requestId, { tap: { seq: body.seq, version: 3, currentSet: 1, points: [...server.points], sets: [0, 0], server: 'A', setFinished: false, matchWon: false } });
    }
    if (opts.loseFirstAnswer && !lost) {
      // The server has applied the tap; the answer never arrives.
      lost = true;
      await route.abort('failed');
      return;
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(server.answers.get(requestId)) });
  });
  return server;
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

test('SCO-005 AC1, AC4: three quick taps count three points in order, targets are at least 44 px, and the long name wraps', async ({ page }) => {
  const server = await stubScoring(page);
  await page.goto('/referee/match/m1');
  const panel = page.getByRole('button', { name: new RegExp(LONG_NAME) });
  await expect(panel).toBeVisible();
  const box = await panel.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  expect(box!.width).toBeGreaterThanOrEqual(44);
  await panel.click();
  await panel.click();
  await panel.click();
  await expect(page.getByText(/Skóre 3 : 0/)).toBeAttached();
  expect(server.points).toEqual([3, 0]);
  await expect(page.getByRole('button', { name: /Späť/ })).toBeDisabled();
  await noOverflow(page);
});

test('LIV-003 AC3: a lost answer is said to be not confirmed yet, the point is sent again once and counted once', async ({ page }) => {
  const server = await stubScoring(page, { loseFirstAnswer: true });
  await page.goto('/referee/match/m1');
  await page.getByRole('button', { name: new RegExp(LONG_NAME) }).click();
  await expect(page.getByText(/Odpoveď servera neprišla/)).toBeVisible();
  await expect(page.getByText(/Čaká na potvrdenie servera/)).toBeVisible();
  await expect(page.getByText(/Skóre 1 : 0/)).toBeAttached({ timeout: 10_000 });
  expect(server.points).toEqual([1, 0]);
  expect(server.taps).toBe(2);
});

test('SCO-005 AC4: a finished set takes no more taps and says confirming the set is not here yet', async ({ page }) => {
  await stubScoring(page);
  await page.route((url) => url.pathname === '/api/referee/matches', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        tables: [{ id: 't1', label: '1', status: 'in_play', matches: [{ ...LIVE_MATCH, score: { currentSet: 1, pointsA: 11, pointsB: 4, setsA: 0, setsB: 0, lastTapSeq: 15 } }] }],
        rest: [],
      }),
    }),
  );
  await page.goto('/referee/match/m1');
  await expect(page.getByText(/Set je ukončený/)).toBeVisible();
  await expect(page.getByRole('button', { name: new RegExp(LONG_NAME) })).toBeDisabled();
  await noOverflow(page);
});

test.describe('TV size', () => {
  test.skip(({ viewport }) => (viewport?.width ?? 0) < 900, 'the phone project checks the stacked layout');

test('SCO-005 AC1, AC4 at TV size: the two panels sit side by side and fill the screen', async ({ page }) => {
  await stubScoring(page);
  await page.goto('/referee/match/m1');
  const a = await page.getByRole('button', { name: new RegExp(LONG_NAME) }).boundingBox();
  const b = await page.getByRole('button', { name: /Mária Kováčová/ }).boundingBox();
  expect(a!.y).toBeCloseTo(b!.y, 0);
  expect(b!.x).toBeGreaterThan(a!.x + a!.width - 1);
  expect(a!.height).toBeGreaterThan(400);
  await noOverflow(page);
});
});
