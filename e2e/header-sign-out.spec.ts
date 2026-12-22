import { expect as baseExpect, test, type Page } from '@playwright/test';
import { openRoute, signInOnPinScreen, startSweepStack, type Audience, type SweepStack } from './route-sweep';

// DSH-015 and SCO-001 item 8 (#1400): signing out from a tournament's header, at phone (390x844) and TV (1920x1080)
// size. Nothing of our own server is faked (#733): the route sweep's stack runs the real server. A fresh page per
// destination (WebKit: a `goto` right after a click collides with the click's own navigation).

const expect = baseExpect.configure({ timeout: 15000 });
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe('signing out from the tournament header', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: SweepStack;

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });

  test.afterAll(async () => {
    await stack?.stop();
  });

  const open = (page: Page, url: string, audience: Audience = 'public') =>
    openRoute(page, { path: url, audience, url: () => url } as never, stack.fixture);
  const entry = (page: Page, role: string) => page.locator('header').getByRole('button', { name: `Odhlásiť sa (${role})`, exact: true });

  /** Opens the menu that holds the sign-outs: "Menu" on a phone, "Odhlásiť sa" on the TV. */
  async function openMenu(page: Page, phone: boolean) {
    await page.locator(phone ? 'header summary[aria-label="Menu"]' : 'header .sign-out-menu summary').click();
  }
  const isPhone = (name: string) => name.startsWith('phone');

  test('SCO-001 AC8, DSH-015 AC3, AC4: a referee logs out from the match list and is back on the PIN screen; the list needs the PIN again', async ({ page }, testInfo) => {
    await open(page, '/t/current/referee', 'referee');
    await expect(page.locator('.ref-page-title h1')).toBeVisible();
    await openMenu(page, isPhone(testInfo.project.name));
    // DSH-015 AC6: no PIN was typed in this browser, so the entry comes from the page itself.
    expect((await entry(page, 'rozhodca').boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await entry(page, 'rozhodca').click();
    await expect(page).toHaveURL(/\/t\/current\/referee\/pin$/);
    await expect(page.locator('#ref-pin')).toBeVisible();
    await expect(page.locator('header .sign-out-menu')).toHaveCount(0);
    // The session is gone on the server too.
    const list = await page.evaluate(async () => (await fetch('/api/referee/t/current/matches')).status);
    expect(list).toBe(401);
  });

  test('DSH-015 AC4: on the public site a buffet sign-out stays on the page', async ({ page }, testInfo) => {
    await signInOnPinScreen(page, stack.fixture.web, 'buffet');
    await expect(page.getByRole('heading', { level: 1, name: 'Hráči a jedlo' })).toBeVisible();
    await page.goto(`${stack.fixture.web}/t/current/tables`);
    await openMenu(page, isPhone(testInfo.project.name));
    await entry(page, 'bufet').click();
    await expect(entry(page, 'bufet')).toHaveCount(0);
    await expect(page).toHaveURL(/\/t\/current\/tables$/);
    await expect(page.locator('[data-header-register]')).toBeVisible();
  });

  test('DSH-015 AC4: on the buffet page the header\'s sign-out shows its PIN screen', async ({ page }, testInfo) => {
    await signInOnPinScreen(page, stack.fixture.web, 'buffet');
    await expect(page.getByRole('heading', { level: 1, name: 'Hráči a jedlo' })).toBeVisible();
    await openMenu(page, isPhone(testInfo.project.name));
    await entry(page, 'bufet').click();
    await expect(page.getByRole('heading', { level: 1, name: 'Prihlásenie do bufetu' })).toBeVisible();
    await expect(page).toHaveURL(/\/t\/current\/buffet$/);
  });

  for (const path of ['/t/current/tables', '/t/current/register', '/t/current/buffet', '/t/current/referee/pin']) {
    test(`DSH-015 AC2, AC5: signed in as admin, the header of ${path} fits every width; without a connection the sign-out says so and keeps the entry`, async ({ page }) => {
      await open(page, path, 'admin');
      await expect(page.locator('header .sign-out-menu')).toHaveCount(1);
      const size = page.viewportSize()!;
      for (const width of [360, 390, 768, 1199, 1200, 1280, 1920]) {
        await page.setViewportSize({ width, height: size.height });
        expect(await overflow(page), `${width} px`).toBeLessThanOrEqual(0);
        await openMenu(page, width < 1200);
        await expect(entry(page, 'admin')).toBeInViewport({ ratio: 1 });
        await page.keyboard.press('Escape');
      }
      await page.setViewportSize(size);
      await openMenu(page, size.width < 1200);
      await page.context().setOffline(true);
      await entry(page, 'admin').click();
      const alert = page.getByRole('alert').filter({ hasText: 'Odhlásenie sa nepodarilo. Skúste to znova.' });
      await expect(alert).toBeInViewport({ ratio: 1 });
      expect(await overflow(page)).toBeLessThanOrEqual(0);
      await page.context().setOffline(false);
      await openMenu(page, size.width < 1200);
      await expect(alert).toHaveCount(0);
      await expect(entry(page, 'admin')).toBeVisible();
    });
  }
});
