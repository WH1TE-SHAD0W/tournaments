import { expect as baseExpect, test, type Page } from '@playwright/test';
import { openRoute, startSweepStack, type Audience, type SweepStack } from './route-sweep';

// DSH-014 and DSH-015 (#1399): the header of `/`, `/turnaje` and `/navod`, signed out and signed in, at phone (390x844)
// and TV (1920x1080) size. Nothing of our own server is faked (#733): the route sweep's stack runs the real server.

const expect = baseExpect.configure({ timeout: 15000 });
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe('the platform header', () => {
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
  const header = (page: Page) => page.locator('header.topbar');

  /** Opens the menu on a phone; on the TV the row is already shown. */
  async function showLinks(page: Page, phone: boolean) {
    if (phone) await header(page).locator('summary[aria-label="Menu"]').click();
  }

  for (const path of ['/', '/turnaje', '/navod']) {
    test(`DSH-014 AC1, AC2, AC5: signed out, ${path} links to the list, the manual and the organisers' sign-in and does not overflow`, async ({ page }, testInfo) => {
      const problems = await open(page, path);
      expect(problems).toEqual({ console: [], page: [], requests: [] });
      await expect(header(page).locator('.brand')).toBeVisible();
      await expect(header(page).locator('.theme-button')).toBeVisible();
      await showLinks(page, testInfo.project.name.startsWith('phone'));
      for (const name of ['Turnaje', 'Návod', 'Pre organizátorov']) {
        const link = header(page).getByRole('link', { name, exact: true });
        await expect(link).toBeVisible();
        expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
      await expect(header(page).getByRole('button', { name: 'Odhlásiť sa' })).toHaveCount(0);
      expect(await overflow(page)).toBeLessThanOrEqual(0);
    });
  }

  test('DSH-014 AC5, DSH-015 AC5: a signed-in header fits every width, and a sign-out without a connection says so and keeps the session', async ({ page }) => {
    await open(page, '/', 'admin');
    await expect(header(page).locator('a[href="/admin"]')).toHaveCount(2);
    const size = page.viewportSize()!;
    for (const width of [320, 390, 768, 1199, 1200, 1920]) {
      await page.setViewportSize({ width, height: size.height });
      expect(await overflow(page), `${width} px`).toBeLessThanOrEqual(0);
      await expect(header(page).locator('.brand')).toBeInViewport({ ratio: 1 });
      await expect(header(page).locator('.theme-button')).toBeInViewport({ ratio: 1 });
    }
    await page.setViewportSize(size);
    await showLinks(page, size.width < 1200);
    await page.context().setOffline(true);
    await header(page).getByRole('button', { name: 'Odhlásiť sa' }).click();
    const alert = page.getByRole('alert').filter({ hasText: 'Odhlásenie sa nepodarilo. Skúste to znova.' });
    await expect(alert).toBeVisible();
    await page.context().setOffline(false);
    await expect(header(page).locator('a[href="/admin"]')).toHaveCount(2);
    // The message takes its own strip; the page still does not scroll sideways.
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });

  test('DSH-014 AC2, DSH-015 AC3, AC4: a signed-in organiser sees "Konzola", signs out from the header and stays on the page', async ({ page }, testInfo) => {
    const phone = testInfo.project.name.startsWith('phone');
    await open(page, '/navod', 'admin');
    await showLinks(page, phone);
    await expect(header(page).getByRole('link', { name: 'Konzola' })).toHaveAttribute('href', '/admin');
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    const button = header(page).getByRole('button', { name: 'Odhlásiť sa' });
    expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await button.click();
    await expect(button).toHaveCount(0);
    await expect(page).toHaveURL(/\/navod$/);
    await showLinks(page, phone);
    await expect(header(page).getByRole('link', { name: 'Pre organizátorov' })).toBeVisible();
    // The session is gone on the server too: the console asks for the password.
    await page.goto(`${stack.fixture.web}/admin/new`);
    await expect(page).toHaveURL(/\/admin\/sign-in/);
  });
});
