import { expect, test, type Page, type Route } from '@playwright/test';

// The public Tables tab (DSH-002) at phone (390x844) and TV (1920x1080) size. `GET /api/public/tables` and
// `GET /api/public/tournament` are route mocks, so the test sets the tables' states; the socket is refused, so the
// tab falls back to reading the list again every 3 s (LIV-006) and a new score shows without a reload.
// Names are synthetic (docs/05-slovak.md). The socket feed itself is covered by the web unit tests.

type Body = Record<string, unknown>;

const playing = (points: [number, number]): Body => ({
  matchId: 'm1',
  status: 'in_play',
  playerA: 'Mária Kováčová',
  playerB: 'Peter Novák',
  bestOf: 5,
  sets: [1, 0],
  points,
  setIndex: 1,
  server: 'A',
  timeoutEndsAt: null,
});

const queued = (matchId: string, playerA: string, playerB: string, called = false): Body => ({
  matchId,
  position: 2,
  called,
  playerA,
  playerB,
});

function tables(points: [number, number]): Body {
  return {
    tables: [
      { id: 't1', label: '1', status: 'in_play', seq: 4, current: playing(points), queue: [queued('m2', 'Ján Horváth', 'Zuzana Hudecová', true)] },
      { id: 't2', label: '2', status: 'free', seq: 1, current: null, queue: [] },
      { id: 't3', label: '3', status: 'out_of_service', seq: 2, current: null, queue: [queued('m3', 'Tomáš Blaho', 'Eva Kráľová')] },
    ],
  };
}

async function serve(page: Page, current: { body: Body }) {
  await page.routeWebSocket(/\/ws/, (ws) => ws.close());
  await page.route(/\/api\/public\/t\/e2e\/tournament/, (route: Route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: 'Rally — Slovenský pohár', date: '2026-12-29', venue: 'Športová hala', divisions: [] }) }),
  );
  await page.route(/\/api\/public\/t\/e2e\/tables(\?|$)/, (route: Route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(current.body) }),
  );
}

const card = (page: Page, name: string) => page.locator('article.table-card').filter({ has: page.getByRole('heading', { name }) });

test.describe('DSH-002 AC1: the Tables tab', () => {
  test('DSH-002 AC1: one card per table with its status, the match in play and the next match of its queue', async ({ page }, testInfo) => {
    await serve(page, { body: tables([7, 5]) });
    await page.goto('/t/e2e/tables');

    await expect(page.locator('article.table-card')).toHaveCount(3);
    const first = card(page, 'STÔL 1');
    await expect(first).toContainText('NAŽIVO');
    await expect(first).toContainText('Mária Kováčová');
    await expect(first).toContainText('Peter Novák');
    await expect(first.locator('.table-points')).toHaveText(['7', '5']);
    await expect(first.locator('.table-next')).toContainText('Ján Horváth');
    await expect(first.locator('.table-next')).toContainText('VYHLÁSENÝ');

    const second = card(page, 'STÔL 2');
    await expect(second).toContainText('VOĽNÝ');
    await expect(second).toContainText('Stôl je pripravený');
    await expect(second).toContainText('Vo fronte stola nie sú ďalšie zápasy');

    const third = card(page, 'STÔL 3');
    await expect(third).toContainText('MIMO PREVÁDZKY');
    await expect(third.locator('.table-next')).toContainText('Tomáš Blaho');

    // No sideways scrolling; the TV puts the cards side by side, the phone stacks them.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    const boxes = await Promise.all([first, second].map((c) => c.boundingBox()));
    const sameRow = Math.abs((boxes[0]?.y ?? 0) - (boxes[1]?.y ?? 1)) < 1;
    expect(sameRow).toBe((testInfo.project.use.viewport?.width ?? 390) > 620);
  });

  test('DSH-002 AC1: the points of the match in play follow the score without a page reload', async ({ page }) => {
    const current = { body: tables([7, 5]) };
    await serve(page, current);
    await page.goto('/t/e2e/tables');
    const first = card(page, 'STÔL 1');
    await expect(first.locator('.table-points')).toHaveText(['7', '5']);

    current.body = tables([8, 5]);
    await expect(first.locator('.table-points')).toHaveText(['8', '5'], { timeout: 10_000 });
  });
});
