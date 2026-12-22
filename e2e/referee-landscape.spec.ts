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
/** #1448: names and a typed referee name far longer than two lines beside the points (synthetic, docs/05-slovak.md). */
const VERY_LONG_NAMES = ['Zuzana Balážová-Hrušovská-Kováčová-Szabová-Molnárová', 'Katarína Kováčová-Horváthová-Balážová-Szabová'];
const LONG_REFEREE = 'Dušan Hudák-Kováč-Horváth-Molnár-Szabó-Baláž';
const CONFIRM_SET = 'Potvrdiť ukončenie setu';
const PORTRAIT = { width: 390, height: 844 };

/** The scoring screen's own controls: an overlay lies over the site header, as the notice does (SCO-005 AC4 Default). */
const screenControls = (page: Page) => page.locator('.ref-scoring-screen a:visible, .ref-scoring-screen button:visible').all();

/** The whole screen fits: no scrolling either way. */
async function expectNoScroll(page: Page, size: { width: number; height: number }) {
  await expect
    .poll(() => page.evaluate(() => {
      const el = document.documentElement;
      return [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight];
    }), { message: `${size.width}x${size.height}: overflow` })
    .toEqual([0, 0]);
}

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

  // #1448: the tests below run in this order and keep what they change: the very long names stay for the later ones
  // (which only makes them stricter), and the match-question test, which moves the match to its second set, is the last.
  test('SCO-005 item 5 (#1448): the match time\'s label and value have the set time\'s style, upright and sideways', async ({ page }) => {
    await setScore(stack, 2, 1);
    await page.setViewportSize(PORTRAIT);
    await openRoute(page, SCREEN, stack.fixture);
    for (const size of [PORTRAIT, SIZES[0]!]) {
      await page.setViewportSize(size);
      const styles = await page.locator('.ref-match-timers').evaluate((el) => {
        const look = (e: Element) => {
          const c = getComputedStyle(e);
          return [c.fontSize, c.fontWeight, c.fontFamily, c.letterSpacing, c.color].join(' ');
        };
        const [set, match] = [...el.children];
        return { labels: [look(set!.querySelector('span')!), look(match!.querySelector('span')!)], values: [look(set!.querySelector('strong')!), look(match!.querySelector('strong')!)] };
      });
      expect(styles.labels[1], `${size.width}x${size.height}: label`).toBe(styles.labels[0]);
      expect(styles.values[1], `${size.width}x${size.height}: value`).toBe(styles.values[0]);
    }
  });

  test('SCO-005 item 5 (#1448): very long names end with an ellipsis and nothing scrolls', async ({ page }) => {
    for (const [i, side] of (['player_a_id', 'player_b_id'] as const).entries()) {
      await sweepSql(stack, `UPDATE players SET name = $1 WHERE id = (SELECT ${side} FROM matches WHERE id = $2)`, [VERY_LONG_NAMES[i], stack.fixture.matchId]);
    }
    await sweepSql(stack, 'UPDATE matches SET referee_name = $1 WHERE id = $2', [LONG_REFEREE, stack.fixture.matchId]);
    await setScore(stack, 10, 11);
    await page.setViewportSize(SIZES[0]!);
    await openRoute(page, SCREEN, stack.fixture);
    await expect(cards(page)).toHaveCount(2);
    for (const size of SIZES) {
      await page.setViewportSize(size);
      await expectNoScroll(page, size);
      for (const name of await page.locator('.ref-score-player > strong').all()) {
        const m = await name.evaluate((el) => ({ overflow: getComputedStyle(el).textOverflow, cut: el.scrollHeight > el.clientHeight }));
        expect(m, `${size.width}x${size.height}: the name ends with an ellipsis`).toEqual({ overflow: 'ellipsis', cut: true });
      }
      for (const control of await page.locator('main a:visible, main button:visible').all()) await expectReachable(control, size);
    }
  });

  test('SCO-009 (#1448): a timeout with no answer shows its retry over the header, and nothing scrolls', async ({ page }) => {
    await setScore(stack, 4, 4);
    const size = SIZES[0]!;
    await page.setViewportSize(size);
    // The connection is lost on the way: the timeout gets no answer.
    await page.route((url) => url.pathname.endsWith('/timeout/start'), (route) => route.abort('failed'));
    await openRoute(page, SCREEN, stack.fixture);
    await page.locator('.ref-control-timeout').first().click();
    await page.getByRole('button', { name: 'Spustiť oddychový čas' }).click();
    const retry = page.getByRole('button', { name: 'Odoslať znova' });
    await expect(retry).toBeVisible();
    await expectNoScroll(page, size);
    for (const control of await screenControls(page)) await expectReachable(control, size);
  });

  test('SCO-006 (#1448): with the set question open, and after it is put aside, nothing scrolls', async ({ page }) => {
    await setScore(stack, 11, 5);
    const size = SIZES[0]!;
    await page.setViewportSize(size);
    await openRoute(page, SCREEN, stack.fixture);
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expectNoScroll(page, size);
    await dialog.getByRole('button', { name: 'Pokračovať v hre' }).click();
    await expect(page.getByRole('button', { name: CONFIRM_SET })).toBeVisible();
    for (const s of SIZES) {
      await page.setViewportSize(s);
      await expectNoScroll(page, s);
      for (const control of await screenControls(page)) await expectReachable(control, s);
    }
  });

  test('SCO-007 (#1448): with the match question open, and after it is put aside, nothing scrolls', async ({ page }) => {
    // The first set is won by A; A is at game point of the second, which decides the best-of-3 match.
    const id = stack.fixture.matchId;
    await sweepSql(stack, 'DELETE FROM games WHERE match_id = $1', [id]);
    await sweepSql(stack, "INSERT INTO games (id, match_id, index, points_a, points_b, started_at, ended_at) VALUES ($1 || '-g1', $1, 1, 11, 5, now() - interval '10 minutes', now() - interval '5 minutes'), ($1 || '-g2', $1, 2, 0, 0, now() - interval '5 minutes', null)", [id]);
    await sweepSql(stack, 'UPDATE live_match_states SET current_set = 2 WHERE match_id = $1', [id]);
    await setScore(stack, 11, 6);
    const size = SIZES[0]!;
    await page.setViewportSize(size);
    await openRoute(page, SCREEN, stack.fixture);
    // The set question comes first; once the set is confirmed the match question opens.
    await page.getByRole('dialog').getByRole('button', { name: CONFIRM_SET }).click();
    const dialog = page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Pokračovať v zápase' }) });
    await expect(dialog).toBeVisible();
    await expectNoScroll(page, size);
    await dialog.getByRole('button', { name: 'Pokračovať v zápase' }).click();
    await expect(page.locator('.ref-score-ask button')).toBeVisible();
    for (const s of SIZES) {
      await page.setViewportSize(s);
      await expectNoScroll(page, s);
      for (const control of await screenControls(page)) await expectReachable(control, s);
    }
  });
});
