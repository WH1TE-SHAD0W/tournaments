import { expect as baseExpect, test, type Page } from '@playwright/test';
import { SWEEP_ROUTES, openRoute, setSweepRegistration, startSweepStack, type SweepStack } from './route-sweep';

// #1442: the tournament headers on narrow phones (DSH-012 item 2) and the player page's back link (DSH-006). Nothing of
// our own server is faked (#733): the route sweep's stack runs the real server with one running tournament
// (`current`, registration open) and synthetic players. The tests share that stack and run in order.

const expect = baseExpect.configure({ timeout: 15000 });
const WIDTHS = [320, 340, 351, 360, 375, 390, 400, 402, 414, 430, 480, 520];

test.describe('tournament headers on a narrow phone', () => {
  test.describe.configure({ mode: 'serial' });
  test.skip(({ viewport }) => (viewport?.width ?? 0) >= 900, 'a phone layout; the widths are set in the tests');
  let stack: SweepStack;

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });

  test.afterAll(async () => {
    await stack?.stop();
  });

  const open = (page: Page, url: string) => openRoute(page, { path: url, audience: 'public', url: () => url } as never, stack.fixture);

  /** At each width: nothing scrolls sideways, and the header's visible parts stand side by side inside the screen. */
  async function expectHeaderFits(page: Page, parts: string[]) {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 844 });
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), { message: `${width}: overflow` })
        .toBeLessThanOrEqual(0);
      const boxes = [];
      for (const part of parts) {
        const el = page.locator(`header ${part}`).filter({ visible: true }).first();
        const box = (await el.count()) > 0 ? await el.boundingBox() : null;
        if (box) boxes.push({ part, left: box.x, right: box.x + box.width });
      }
      expect(boxes.length, `${width}: the logo, the menu and one more part`).toBeGreaterThanOrEqual(3);
      expect(boxes[0]!.left, `${width}: ${boxes[0]!.part}`).toBeGreaterThanOrEqual(0);
      expect(boxes.at(-1)!.right, `${width}: ${boxes.at(-1)!.part}`).toBeLessThanOrEqual(width);
      for (const [i, box] of boxes.slice(1).entries()) {
        expect(box.left - boxes[i]!.right, `${width}: the gap between ${boxes[i]!.part} and ${box.part}`).toBeGreaterThanOrEqual(3.5);
      }
      // The part after the logo keeps a clear gap from it.
      expect(boxes[1]!.left - boxes[0]!.right, `${width}: the gap after the logo`).toBeGreaterThanOrEqual(5.5);
    }
  }

  /** The open menu is not cut off on either side, which no scroll width would show. Leaves the menu closed. */
  async function expectMenuFits(page: Page) {
    await page.setViewportSize({ width: 320, height: 844 });
    const menu = page.locator('header summary').filter({ visible: true }).first();
    await menu.click();
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 844 });
      const list = (await page.locator('header .sign-in-menu-list').boundingBox())!;
      expect.soft(list.x, `${width}: the menu's left edge`).toBeGreaterThanOrEqual(0);
      expect.soft(list.x + list.width, `${width}: the menu's right edge`).toBeLessThanOrEqual(width);
    }
    await menu.click();
    await expect(page.locator('header .sign-in-menu-list')).toBeHidden();
  }

  test('DSH-012 AC2: with registration open, the public header fits from 320 px', async ({ page }) => {
    await open(page, '/t/current/tables');
    await expect(page.locator('header .header-register')).toHaveText('Registrácia');
    await expectHeaderFits(page, ['.brand', 'summary', '.header-register', '.theme-button']);
    await expectMenuFits(page);
  });

  test('DSH-012 AC2: the registration header keeps its label clear of the logo and fits from 320 px', async ({ page }) => {
    await open(page, '/t/current/register');
    // Below 520 px the label, which the page's heading repeats, gives its room to the theme toggle (PLT-012 item 5).
    await expect(page.locator('header .register-top-label')).toBeHidden();
    await page.setViewportSize({ width: 520, height: 844 });
    await expect(page.locator('header .register-top-label')).toBeVisible();
    await expectHeaderFits(page, ['.brand', '.register-top-label', 'summary', '.register-back-link', '.theme-button']);
  });

  test('DSH-012 AC2: the confirmation header keeps its mark clear of the logo and fits from 320 px', async ({ page }) => {
    await open(page, '/t/current/register/confirmation');
    await expect(page.locator('header .register-top-label')).toBeVisible();
    await expectHeaderFits(page, ['.brand', '.register-top-label', 'summary', '.register-back-link', '.theme-button']);
  });

  test('DSH-012 AC2: the registration headers fit after a visit to the player page, whose styles stay loaded', async ({ page }) => {
    await open(page, `/t/current/player?token=${encodeURIComponent(stack.fixture.playerToken)}`);
    const css = await page.evaluate(() => [...document.querySelectorAll('style')].map((s) => s.textContent ?? '').find((s) => s.includes('.player-identity-card')) ?? '');
    expect(css, 'the player page\'s styles').not.toBe('');
    for (const url of ['/t/current/register', '/t/current/register/confirmation']) {
      await open(page, url);
      await page.addStyleTag({ content: css });
      await expectHeaderFits(page, ['.brand', '.register-top-label', 'summary', '.register-back-link', '.theme-button']);
    }
  });

  test('DSH-006 AC1: the player page\'s "Živý turnaj" link opens the tournament\'s public page', async ({ page }) => {
    await open(page, `/t/current/player?token=${encodeURIComponent(stack.fixture.playerToken)}`);
    const back = page.locator('header').getByRole('link', { name: 'Živý turnaj' });
    await expect(back).toHaveAttribute('href', '/t/current/tables');
    await expectHeaderFits(page, ['.brand', 'summary', '.register-back-link', '.theme-button']);
    await back.click();
    await expect(page).toHaveURL(/\/t\/current\/tables$/);
    await expect(page.locator('header.topbar')).toBeVisible();
  });

  test('PLT-012 AC5, DSH-012 AC2: the referee, buffet and console headers fit with the theme toggle from 320 px', async ({ page }) => {
    test.setTimeout(120_000);
    const find = (path: string) => SWEEP_ROUTES.find((r) => r.path === path)!;
    await openRoute(page, find('/t/$tournamentId/referee/pin'), stack.fixture);
    await expectHeaderFits(page, ['.brand', 'summary', '.theme-button']);
    await openRoute(page, find('/t/$tournamentId/referee'), stack.fixture);
    await expectHeaderFits(page, ['.brand', 'summary', '.ref-public-link', '.theme-button']);
    await expectMenuFits(page);
    await openRoute(page, find('/t/$tournamentId/referee/match/$id'), stack.fixture);
    await expectHeaderFits(page, ['.brand', 'summary', '.ref-public-link', '.theme-button']);
    // Out of the net the list's header carries the offline badge too.
    await page.context().setOffline(true);
    await expect(page.locator('header .ref-offline-badge')).toBeVisible();
    await expectHeaderFits(page, ['.brand', 'summary', '.ref-offline-badge', '.ref-public-link', '.theme-button']);
    await expectMenuFits(page);
    await page.context().setOffline(false);
    await openRoute(page, find('/t/$tournamentId/buffet'), stack.fixture);
    await expectHeaderFits(page, ['.brand', 'summary', '.register-back-link', '.theme-button']);
    await openRoute(page, find('/admin/t/$tournamentId/setup'), stack.fixture);
    await expectHeaderFits(page, ['.brand', 'summary', '.theme-button']);
  });

  test('DSH-012 AC2, AC7: with registration closed, the live badge shrinks to its dot at 360 px and the header fits from 320 px', async ({ page }) => {
    await setSweepRegistration(stack.fixture.web, 'close');
    await open(page, '/t/current/tables');
    const badge = page.locator('header .event-date');
    await expect(badge).toContainText('NAŽIVO');
    await expect(page.locator('header .header-registration-closed')).toBeVisible();
    await expectHeaderFits(page, ['.brand', 'summary', '.event-date-block', '.theme-button']);
    await page.setViewportSize({ width: 360, height: 844 });
    expect((await badge.boundingBox())!.width).toBeLessThanOrEqual(12);
    await page.setViewportSize({ width: 390, height: 844 });
    expect((await badge.boundingBox())!.width).toBeGreaterThan(100);
  });
});
