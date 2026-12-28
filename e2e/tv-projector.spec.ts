import { expect as baseExpect, test, type Page } from '@playwright/test';
import { startSweepStack, type SweepStack } from './route-sweep';

// #1698: the toggle in the TV's top panel and the projector mode (DSH-007 AC18). TV project only (1920x1080, WebKit),
// against the route sweep's real server and a fresh, migrated database. That every page of a full tournament fits the
// screen in this mode is checked in tv-fit.spec.ts.

const expect = baseExpect.configure({ timeout: 15000 });
let nudge = 0;
const wake = async (page: Page) => {
  nudge = (nudge + 1) % 50;
  await page.mouse.move(700 + nudge, 500);
  await expect(page.locator('.tv-look-toggle')).toHaveAttribute('data-awake', 'true');
};

test.describe('DSH-007 AC18: the projector mode', () => {
  test.beforeEach(() => {
    test.skip(test.info().project.name !== 'tv-webkit', 'TV size only');
  });
  let stack: SweepStack | null = null;
  test.beforeAll(async () => {
    if (test.info().project.name !== 'tv-webkit') return;
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });
  test.afterAll(async () => {
    await stack?.stop();
  });

  for (const theme of ['dark', 'light']) {
    test(`DSH-007 AC18: the toggle switches the look there and back, moves nothing and is remembered (${theme})`, async ({ page }, info) => {
      test.setTimeout(90_000);
      const { web } = stack!.fixture;
      const saves: string[] = [];
      page.on('request', (r) => {
        if (r.method() !== 'GET') saves.push(`${r.method()} ${r.url()}`);
      });
      await page.addInitScript((t) => localStorage.setItem('rally-theme', t), theme);
      await page.goto(`${web}/t/current/tv`);
      await expect(page.locator('article.tv-court-card').first()).toBeVisible();
      const main = page.locator('main.tv-mode');
      await expect(main).not.toHaveClass(/tv-projector/);

      // Today's look is unchanged: the toggle is a real button of at least 44 px that takes no room and meets nothing.
      const toggle = page.locator('header .tv-look-toggle');
      await wake(page);
      await expect(toggle).toHaveAccessibleName('Režim pre projektor');
      await expect(toggle).toHaveCSS('opacity', '1');
      const box = (await toggle.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
      const moved = await toggle.evaluate((el: HTMLElement) => {
        const places = () => [...document.querySelectorAll('.tv-header > *, .tv-live, .tv-title, .tv-fit, .tv-court-card')].map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].join(); }).join(';');
        const shown = places();
        el.style.display = 'none';
        const without = places();
        el.style.display = '';
        const own = el.getBoundingClientRect();
        const name = document.querySelector('.tv-event-name')!.getBoundingClientRect();
        return { same: shown === without, clear: name.right <= own.left };
      });
      expect(moved).toEqual({ same: true, clear: true });
      await page.screenshot({ path: info.outputPath(`tv-standard-${theme}.png`) });

      await toggle.click();
      await expect(main).toHaveClass(/tv-projector/);
      await expect(page.locator('.tv-wall-card').first()).toBeVisible();
      await expect(page.locator('header')).toContainText('Prítomní');
      await expect(toggle).toHaveAccessibleName('Bežný vzhľad');
      const size = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight]);
      expect(size).toEqual([1920, 1080]);
      const wall = await main.evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(wall).toBe(theme === 'dark' ? 'rgb(5, 6, 8)' : 'rgb(241, 245, 249)');
      // The design's condensed face for the figures (#1704), from this server, with the Slovak letters (I18N-004).
      await expect(page.locator('.tv-wall-label').first()).toHaveCSS('font-family', /^"?Barlow Condensed/);
      const faces = await page.evaluate(async () => (await document.fonts.load("800 40px 'Barlow Condensed'", '0123456789áäčďéíĺľňóôŕšťúýž')).map((face) => face.status));
      expect(faces).toEqual(['loaded', 'loaded']);
      await page.screenshot({ path: info.outputPath(`tv-projector-${theme}.png`) });

      await page.reload();
      await expect(main).toHaveClass(/tv-projector/);
      await wake(page);
      await toggle.click();
      await expect(main).not.toHaveClass(/tv-projector/);
      await page.reload();
      await expect(page.locator('article.tv-court-card').first()).toBeVisible();
      await expect(main).not.toHaveClass(/tv-projector/);
      expect(saves).toEqual([]);
    });
  }

  test('DSH-007 AC18, AC14: the toggle fades with the controls and a first press only shows it', async ({ page }) => {
    await page.clock.install();
    await page.goto(`${stack!.fixture.web}/t/current/tv`);
    await expect(page.locator('article.tv-court-card').first()).toBeVisible();
    const toggle = page.locator('.tv-look-toggle');
    await wake(page);
    await page.clock.fastForward(5_100);
    await expect(toggle).toHaveAttribute('data-awake', 'false');
    await expect(toggle).toHaveCSS('pointer-events', 'none');
    await expect(page.locator('.tv-controls')).toHaveAttribute('data-awake', 'false');
    const box = (await toggle.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(toggle).toHaveAttribute('data-awake', 'true');
  });

  for (const look of ['standard', 'projector']) {
    test(`DSH-007 AC18, AC16: a small projector and a phone never scroll sideways (${look})`, async ({ page }) => {
      test.setTimeout(90_000);
      await page.addInitScript((l) => localStorage.setItem('tv-look:current', l), look);
      await page.goto(`${stack!.fixture.web}/t/current/tv`);
      await expect(page.locator(look === 'projector' ? '.tv-wall-card' : '.tv-court-card').first()).toBeVisible();
      for (const [width, height] of [[1280, 720], [1024, 768], [390, 844]] as const) {
        await page.setViewportSize({ width, height });
        await expect.poll(() => page.evaluate(() => [window.innerWidth, Math.max(0, document.documentElement.scrollWidth - window.innerWidth)]), { message: `${width}×${height}` }).toEqual([width, 0]);
      }
    });
  }
});
