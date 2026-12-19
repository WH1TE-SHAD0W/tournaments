import { expect as baseExpect, test, type Page } from '@playwright/test';
import { openRoute, setSweepRegistration, signInOnPinScreen, startSweepStack, type Audience, type SweepStack } from './route-sweep';

// DSH-012 items 6-8 and DSH-006 item 3 (#1226): the header's "Registrácia" button while registration is open, the quiet
// "Registrácia uzavretá" while it is closed, nothing for a signed-in visitor, and the Hráč tab's link; at phone
// (390x844) and desktop (1920x1080) size. Nothing of our own server is faked (#733): the route sweep's stack runs the
// real server against a fresh, migrated Postgres seeded with one running tournament (`current`, registration open) and
// synthetic players (docs/05-slovak.md). The tests share that stack and run in order.

const expect = baseExpect.configure({ timeout: 15000 });
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe('the register button in the tournament header', () => {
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

  test('DSH-012 AC6: while registration is open, a big orange "Registrácia" button replaces the live badge and opens the form', async ({ page }) => {
    const problems = await open(page, '/t/current/tables');
    // The signed-in checks of a visitor without a session fail no request (PLT-010).
    expect(problems).toEqual({ console: [], page: [], requests: [] });
    const header = page.locator('header.topbar');
    const button = header.locator('[data-header-register]');
    await expect(button).toBeVisible();
    await expect(button).toHaveText('Registrácia');
    await expect(header.locator('.event-date')).toHaveCount(0);
    // Prominent: a 44 px tap target on the accent colour, not the header's background.
    expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    const colours = await button.evaluate((el) => ({
      bg: getComputedStyle(el).backgroundColor,
      header: getComputedStyle(el.closest('header')!).backgroundColor,
    }));
    expect(colours.bg).not.toBe(colours.header);
    expect(colours.bg).not.toBe('rgba(0, 0, 0, 0)');
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    // Beside the sign-in menu (or links) and the theme toggle, on one row.
    const centre = async (selector: string) => {
      const b = await header.locator(selector).filter({ visible: true }).first().boundingBox();
      return b ? b.y + b.height / 2 : NaN;
    };
    const row = await centre('[data-header-register]');
    for (const other of ['.theme-button', '.sign-in-summary, .sign-in-links-wide']) {
      expect(Math.abs((await centre(other)) - row)).toBeLessThanOrEqual(4);
    }
    await button.click();
    await expect(page).toHaveURL(/\/t\/current\/register$/);
    // REG-001 AC2: no key in the address, and the form is there.
    await expect(page.getByLabel(/Meno/).first()).toBeVisible();
  });

  test('DSH-006 AC3: without a personal link the Hráč tab links to the registration form while it is open', async ({ page }) => {
    await open(page, '/t/current/player-view');
    const link = page.locator('[data-player-tab-register]');
    await expect(link).toBeVisible();
    await expect(link).toHaveText('Registrovať sa');
    expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await link.click();
    await expect(page).toHaveURL(/\/t\/current\/register$/);
  });

  test('DSH-012 AC8: a visitor with a personal link sees the live badge only, nothing about registration', async ({ page }) => {
    await page.addInitScript(
      (token) => localStorage.setItem('rally_player_link:current', `/t/current/player?token=${token}`),
      stack.fixture.playerToken,
    );
    await open(page, '/t/current/tables');
    const header = page.locator('header.topbar');
    await expect(header.locator('.event-date')).toContainText('NAŽIVO');
    await expect(header.locator('[data-header-register]')).toHaveCount(0);
    await expect(header.getByText('Registrácia uzavretá')).toHaveCount(0);
  });

  for (const role of ['referee', 'buffet'] as const) {
    test(`DSH-012 AC8: after a ${role} PIN sign-in on this phone the header shows the live badge only`, async ({ page }) => {
      await signInOnPinScreen(page, stack.fixture.web, role);
      await open(page, '/t/current/tables', role);
      const header = page.locator('header.topbar');
      await expect(header.locator('.event-date')).toContainText('NAŽIVO');
      await expect(header.locator('[data-header-register]')).toHaveCount(0);
      await expect(header.getByText('Registrácia uzavretá')).toHaveCount(0);
    });
  }

  test('DSH-012 AC8: with an admin session the header shows the live badge only', async ({ page }) => {
    const problems = await open(page, '/t/current/tables', 'admin');
    const header = page.locator('header.topbar');
    await expect(header.locator('.event-date')).toContainText('NAŽIVO');
    await expect(header.locator('[data-header-register]')).toHaveCount(0);
    await expect(header.getByText('Registrácia uzavretá')).toHaveCount(0);
    expect(problems.requests).toEqual([]);
  });

  test('DSH-012 AC7, DSH-006 AC3: while registration is closed, the badge stays with a small "Registrácia uzavretá"', async ({ page }) => {
    await setSweepRegistration(stack.fixture.web, 'close');
    try {
      await open(page, '/t/current/tables');
      const header = page.locator('header.topbar');
      await expect(header.locator('.event-date')).toContainText('NAŽIVO');
      const note = header.getByText('Registrácia uzavretá');
      await expect(note).toBeVisible();
      await expect(header.locator('[data-header-register]')).toHaveCount(0);
      expect(await note.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeLessThanOrEqual(12);
      expect(await overflow(page)).toBeLessThanOrEqual(0);
      // The Hráč tab: only the quiet closed text, no link.
      await page.locator('a.tab-button', { hasText: 'Hráč' }).click();
      await expect(page.locator('.player-tab-registration-closed')).toHaveText('Registrácia uzavretá');
      await expect(page.locator('[data-player-tab-register]')).toHaveCount(0);
      // REG-001 AC3: the form says it is closed.
      await page.goto(`${stack.fixture.web}/t/current/register`);
      await expect(page.locator('form')).toHaveCount(0);
    } finally {
      await setSweepRegistration(stack.fixture.web, 'open');
    }
  });
});
