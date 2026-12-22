import { expect as baseExpect, test, type Locator, type Page } from '@playwright/test';
import { openRoute, startSweepStack, sweepSql, SWEEP_ROUTES, type SweepStack } from './route-sweep';

// SCO-005 item 5 Default (#1417): a phone held sideways. The points take the card's height, and the whole scoring screen
// fits without scrolling, every control at least 44 px. Nothing of our own server is faked (#733): the route sweep's stack
// runs the real server on a fresh, migrated Postgres database, with one match started by this run's referee device.

const expect = baseExpect.configure({ timeout: 15000 });
const SCREEN = SWEEP_ROUTES.find((r) => r.path === '/t/$tournamentId/referee/match/$id')!;
/** Long synthetic names for both players of the match: they wrap beside the points and must not push them out. */
const LONG_NAMES = ['Zuzana Balážová-Hrušovská', 'Zdenka Kováčová-Horváthová'];

const SIZES = [
  { width: 844, height: 390 },
  { width: 667, height: 375 },
  // The same phone with the browser's bars, and a large phone that is wider than the 900 px of the wide layout.
  { width: 667, height: 331 },
  { width: 932, height: 430 },
];

const cards = (page: Page) => page.locator('.ref-score-player');

/** Every control of the screen is inside the viewport without scrolling, 44 px or more, and not covered by another. */
async function expectReachable(control: Locator, size: { width: number; height: number }) {
  const label = await control.evaluate((el) => el.getAttribute('aria-label') ?? el.textContent);
  const box = (await control.boundingBox())!;
  // Layout rounds sub-pixels (a 44 px target can measure 43.99): compare to one decimal.
  expect(Math.round(box.width * 10) / 10, `${label}: width`).toBeGreaterThanOrEqual(44);
  expect(Math.round(box.height * 10) / 10, `${label}: height`).toBeGreaterThanOrEqual(44);
  expect(box.x, `${label}: left`).toBeGreaterThanOrEqual(0);
  expect(box.y, `${label}: top`).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, `${label}: right`).toBeLessThanOrEqual(size.width);
  expect(box.y + box.height, `${label}: bottom`).toBeLessThanOrEqual(size.height);
  const own = await control.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return hit !== null && el.contains(hit);
  });
  expect(own, `${label}: a tap in its middle reaches it`).toBe(true);
}

/** Puts the started match at a score (no route sets one) and renews its lock, which runs out after two quiet minutes. */
async function setScore(stack: SweepStack, a: number, b: number) {
  const id = stack.fixture.matchId;
  await sweepSql(stack, 'UPDATE live_match_states SET points_a = $1, points_b = $2 WHERE match_id = $3', [a, b, id]);
  await sweepSql(stack, "UPDATE matches SET lock_expiry = now() + interval '10 minutes' WHERE id = $1", [id]);
}

test.describe('scoring on a phone held sideways', () => {
  test.describe.configure({ mode: 'serial' });
  test.skip(({ viewport }) => (viewport?.width ?? 0) >= 900, 'a phone layout; the sizes are set in the tests');
  let stack: SweepStack;

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    stack = await startSweepStack();
    for (const [i, side] of (['player_a_id', 'player_b_id'] as const).entries()) {
      await sweepSql(stack, `UPDATE players SET name = $1 WHERE id = (SELECT ${side} FROM matches WHERE id = $2)`, [LONG_NAMES[i], stack.fixture.matchId]);
    }
  });

  test.afterAll(async () => {
    await stack?.stop();
  });

  for (const score of [[7, 4], [10, 11]] as const) {
    test(`SCO-005 AC5 Default, AC4: at ${score.join(':')} the points take at least 60% of the card, and nothing is cut off`, async ({ page }) => {
      await setScore(stack, score[0], score[1]);
      await page.setViewportSize(SIZES[0]!);
      await openRoute(page, SCREEN, stack.fixture);
      await expect(cards(page)).toHaveCount(2);
      for (const size of SIZES) {
        await page.setViewportSize(size);
        const at = `${size.width}x${size.height}`;
        // The whole screen fits: no scrolling either way.
        await expect
          .poll(() => page.evaluate(() => {
            const el = document.documentElement;
            return [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight];
          }), { message: `${at}: overflow` })
          .toEqual([0, 0]);
        for (const card of await cards(page).all()) {
          const m = await card.evaluate((el) => {
            const points = el.querySelector<HTMLElement>('.ref-current-points')!;
            const fit = points.parentElement!;
            const rect = (e: Element) => e.getBoundingClientRect();
            const cut = [...el.querySelectorAll<HTMLElement>('strong, .ref-sets-won, .ref-select-score')].filter((e) => {
              const [r, c, p] = [rect(e), rect(el), rect(points)];
              return r.left < c.left || r.right > p.left || r.top < c.top || r.bottom > c.bottom;
            });
            const ball = el.querySelector('.ref-panel-ball')!;
            return {
              ratio: parseFloat(getComputedStyle(points).fontSize) / rect(el).height,
              clipped: fit.scrollWidth - fit.clientWidth,
              cut: cut.map((e) => e.className || e.tagName),
              ballClear: rect(ball).left >= rect(points).right,
            };
          });
          expect(m.ratio, `${at}: points against the card height`).toBeGreaterThanOrEqual(0.6);
          expect(m.clipped, `${at}: points clipped`).toBeLessThanOrEqual(0);
          expect(m.cut, `${at}: cut off or over the points`).toEqual([]);
          expect(m.ballClear, `${at}: the serve ball beside the points`).toBe(true);
        }
        for (const control of await page.locator('main a:visible, main button:visible').all()) await expectReachable(control, size);
      }
    });
  }

  test('SCO-005 AC4 Default: in landscape a waiting point, its "not synced" badge and the undo notice move no button', async ({ page, context }) => {
    await setScore(stack, 3, 2);
    // The smallest size: the least height to spare.
    const size = SIZES[2]!;
    await page.setViewportSize(size);
    await openRoute(page, SCREEN, stack.fixture);
    const undo = page.locator('.ref-undo-large');
    const card = cards(page).first();
    const points = card.locator('.ref-current-points');
    await expect(points).toHaveText(/^\d+$/);
    const start = Number(await points.textContent());
    const before = await undo.boundingBox();

    // Offline, the tap stays on its way for as long as the test looks.
    await context.setOffline(true);
    await card.click();
    await expect(card.locator('.ref-pending-chip')).toBeVisible();
    const badge = page.locator('.ref-score-main > .ref-offline-badge');
    await expect(badge).toBeInViewport({ ratio: 1 });
    expect(await undo.boundingBox()).toEqual(before);

    await context.setOffline(false);
    await expect(card.locator('.ref-pending-chip')).toHaveCount(0);
    await expect(points).toHaveText(String(start + 1));

    await undo.click();
    const notice = page.locator('.ref-score-notice');
    await expect(notice).toBeInViewport({ ratio: 1 });
    await expect(points).toHaveText(String(start));
    expect(await undo.boundingBox()).toEqual(before);
    // The notice lies over the site header; every control of the scoring screen, its own button included, stays reachable.
    for (const control of await page.locator('.ref-scoring-screen a:visible, .ref-scoring-screen button:visible').all()) {
      await expectReachable(control, size);
    }
    await notice.getByRole('button').click();
    await expect(notice).toHaveCount(0);
  });
});
