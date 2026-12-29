import { expect as baseExpect, test, type Page } from '@playwright/test';
import { SWEEP_ROUTES, openRoute, signInAdminPage, startSweepStack, type SweepStack } from './route-sweep';

// PLT-012 item 5 (#1709): one light or dark setting for the whole app, with its toggle in every screen's header. Phone
// (390x844) and TV size (1920x1080), against the route sweep's real server (#733). Each screen is opened directly, never
// after a public page, since only the public pages used to set the theme.

const expect = baseExpect.configure({ timeout: 15000 });
const TO_LIGHT = 'Prepnúť na svetlý vzhľad';
const TO_DARK = 'Prepnúť na tmavý vzhľad';
/** The dark and the light page background (styles/theme.css), as the browser paints it. */
const BACKGROUND = { dark: 'rgb(11, 11, 16)', light: 'rgb(244, 244, 246)' };

const SCREENS = [
  '/',
  '/turnaje',
  '/t/$tournamentId/tables',
  '/t/$tournamentId/player',
  '/t/$tournamentId/register',
  '/t/$tournamentId/register/confirmation',
  '/t/$tournamentId/referee/pin',
  '/t/$tournamentId/referee',
  '/t/$tournamentId/referee/match/$id',
  '/t/$tournamentId/buffet',
  '/admin/sign-in',
  '/admin',
  '/admin/system',
  '/admin/t/$tournamentId/setup',
  '/admin/t/$tournamentId/control',
];

const themeOf = (page: Page) => page.evaluate(() => [...document.documentElement.classList].filter((c) => c === 'light' || c === 'dark'));
const shownBackground = (page: Page) => page.locator('main').first().evaluate((el) => getComputedStyle(el).backgroundColor);

test.describe('PLT-012 AC5: one theme on every screen', () => {
  let stack: SweepStack;
  test.beforeAll(async () => {
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });
  test.afterAll(async () => {
    await stack?.stop();
  });

  for (const path of SCREENS) {
    test(`PLT-012 AC5: ${path} follows the stored theme and its header's toggle switches and keeps it`, async ({ page }, info) => {
      const route = SWEEP_ROUTES.find((r) => r.path === path)!;
      await page.goto(`${stack.fixture.web}/favicon.svg`);
      await page.evaluate(() => localStorage.setItem('rally-theme', 'light'));
      await openRoute(page, route, stack.fixture);
      expect(await themeOf(page)).toEqual(['light']);
      expect(await shownBackground(page)).toBe(BACKGROUND.light);

      const toggle = page.locator('header .theme-button');
      await expect(toggle).toHaveCount(1);
      await expect(toggle).toHaveAccessibleName(TO_DARK);
      const box = (await toggle.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
      expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
      const name = path.replace(/\W+/g, '-');
      await page.screenshot({ path: info.outputPath(`theme${name}-light.png`) });

      await toggle.click();
      await expect(toggle).toHaveAccessibleName(TO_LIGHT);
      expect(await themeOf(page)).toEqual(['dark']);
      await expect.poll(() => shownBackground(page)).toBe(BACKGROUND.dark);
      await page.mouse.move(1, 300);
      await page.screenshot({ path: info.outputPath(`theme${name}-dark.png`) });
      await page.reload();
      await expect(toggle).toHaveAccessibleName(TO_LIGHT);
      expect(await themeOf(page)).toEqual(['dark']);
    });
  }

  test('PLT-012 AC5: a choice made on one screen is kept while moving through the app, and without one the app is dark', async ({ page }) => {
    const { web } = stack.fixture;
    await page.goto(`${web}/t/current/tables`);
    await expect(page.locator('header .theme-button')).toBeVisible();
    expect(await themeOf(page)).toEqual(['dark']);
    await page.locator('header .theme-button').click();
    expect(await themeOf(page)).toEqual(['light']);
    // Inside the app, with no reload: the public shell goes away and the start page and the sign-in come.
    await page.locator('header .brand').click();
    await expect(page).toHaveURL(`${web}/`);
    expect(await themeOf(page)).toEqual(['light']);
    await signInAdminPage(page, web);
    await page.goto(`${web}/admin`);
    await expect(page.locator('.admin-header .theme-button')).toHaveAccessibleName(TO_DARK);
    await page.locator('.admin-header .theme-button').click();
    await page.locator('.admin-header .brand').click();
    await expect(page.locator('header.topbar .theme-button')).toHaveAccessibleName(TO_LIGHT);
    expect(await themeOf(page)).toEqual(['dark']);
  });

  for (const look of ['standard', 'projector'] as const) {
    test(`PLT-012 AC5, DSH-007 AC14: the TV's top panel has the toggle beside the projector's, and it hides with the controls (${look})`, async ({ page }, info) => {
      test.skip(info.project.name !== 'tv-webkit', 'TV size only');
      await page.addInitScript((l) => localStorage.setItem('tv-look:current', l), look);
      await page.clock.install();
      await page.goto(`${stack.fixture.web}/t/current/tv`);
      await expect(page.locator(look === 'projector' ? '.tv-wall-card' : '.tv-court-card').first()).toBeVisible();
      expect(await themeOf(page)).toEqual(['dark']);
      const toggle = page.locator('header .theme-button');
      await expect(toggle).toHaveCSS('opacity', '0');
      await expect(toggle).toHaveCSS('pointer-events', 'none');

      await page.mouse.move(700, 500);
      await page.mouse.move(705, 505);
      await expect(toggle).toHaveAttribute('data-awake', 'true');
      await page.clock.runFor(400);
      await expect(toggle).toHaveCSS('opacity', '1');
      const [box, other] = [(await toggle.boundingBox())!, (await page.locator('.tv-look-toggle').boundingBox())!];
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
      expect(other.x - (box.x + box.width)).toBeGreaterThanOrEqual(4);
      expect(other.x - (box.x + box.width)).toBeLessThanOrEqual(12);
      await page.screenshot({ path: info.outputPath(`theme-tv-${look}-dark.png`) });
      await toggle.click();
      expect(await themeOf(page)).toEqual(['light']);
      await page.screenshot({ path: info.outputPath(`theme-tv-${look}-light.png`) });

      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.clock.fastForward(5_100);
      await expect(toggle).toHaveAttribute('data-awake', 'false');
      await expect(toggle).toHaveCSS('pointer-events', 'none');
      // A press on the hidden toggle only shows it. No move first, as with a touch: a move shows the controls by itself.
      await page.mouse.down();
      await page.mouse.up();
      await expect(toggle).toHaveAttribute('data-awake', 'true');
      expect(await themeOf(page)).toEqual(['light']);
    });
  }
});
