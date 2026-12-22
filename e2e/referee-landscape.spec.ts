import { expect as baseExpect, test, type Locator, type Page } from '@playwright/test';
import { openRoute, startSweepStack, sweepSql, SWEEP_PLAYER_NAMES, SWEEP_ROUTES, type SweepStack } from './route-sweep';

// SCO-005 item 5 Default (#1417): a phone held sideways. The points take the card's height, and the whole scoring screen
// fits without scrolling, every control at least 44 px. Nothing of our own server is faked (#733): the route sweep's stack
// runs the real server on a fresh, migrated Postgres database, with one match started by this run's referee device.

const expect = baseExpect.configure({ timeout: 15000 });
const SCREEN = SWEEP_ROUTES.find((r) => r.path === '/t/$tournamentId/referee/match/$id')!;
/** A long synthetic name: it wraps beside the points and must not push them out. */
const LONG_NAME = 'Zuzana Balážová-Hrušovská';

const SIZES = [
  { width: 844, height: 390 },
  { width: 667, height: 375 },
  // The same phone with the browser's bars, and a large phone that is wider than the 900 px of the wide layout.
  { width: 667, height: 331 },
  { width: 932, height: 430 },
];

const cards = (page: Page) => page.locator('.ref-score-player');

/** Every control of the screen is inside the viewport without scrolling, 44 px or more, and not covered by another. */
async function expectReachable(page: Page, control: Locator, size: { width: number; height: number }) {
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
    await sweepSql(stack, 'UPDATE players SET name = $1 WHERE name = $2', [LONG_NAME, SWEEP_PLAYER_NAMES[0]]);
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
        for (const control of await page.locator('main a:visible, main button:visible').all()) await expectReachable(page, control, size);
      }
    });
  }

  test('SCO-005 AC4 Default: a tap in landscape counts, and no button moves while the point is on its way', async ({ page }) => {
    await setScore(stack, 3, 2);
    await page.setViewportSize(SIZES[1]!);
    await openRoute(page, SCREEN, stack.fixture);
    const undo = page.locator('.ref-undo-large');
    const points = cards(page).first().locator('.ref-current-points');
    await expect(points).toHaveText(/^\d+$/);
    const start = Number(await points.textContent());
    const before = await undo.boundingBox();
    await cards(page).first().click();
    expect(await undo.boundingBox()).toEqual(before);
    await expect(points).toHaveText(String(start + 1));
    await expect(undo).toBeEnabled();
    expect(await undo.boundingBox()).toEqual(before);
  });
});
