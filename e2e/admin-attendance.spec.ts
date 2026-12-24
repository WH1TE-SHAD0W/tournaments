import { expect as baseExpect, test } from '@playwright/test';
import { signInAdminPage, startSweepStack, SWEEP_PLAYER_NAMES, type SweepStack } from './route-sweep';

// ADM-021 (#1477): the "Prítomný" tick at the desk, at phone (390x844) and TV (1920x1080) size, WebKit, on the real
// server (route sweep stack, #733). Names are synthetic (docs/05-slovak.md).
const expect = baseExpect.configure({ timeout: 15000 });

test.describe('ADM-021: marking who has arrived, on the real server', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: SweepStack;

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });

  test.afterAll(async () => {
    await stack?.stop();
  });

  test('ADM-021 AC1, AC5: the tick is on screen without scrolling the table sideways, 44 px tall, shows the time, moves the counter and survives a reload', async ({ page }) => {
    const web = stack.fixture.web;
    await signInAdminPage(page, web);
    const name = SWEEP_PLAYER_NAMES[1]!;
    await page.goto(`${web}/admin/t/current/players`);
    const row = page.getByRole('row', { name: new RegExp(name) });
    const tick = row.getByRole('button', { name: /^Prítomný/ });
    await expect(tick).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByText('Prítomní 0 / 4')).toBeVisible();

    const scroller = page.locator('.admin-table-scroll');
    await tick.scrollIntoViewIfNeeded();
    const width = page.viewportSize()!.width;
    const onScreen = async () => {
      const box = (await tick.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      // The name stands beside it, on screen too.
      const label = (await row.getByText(name, { exact: true }).boundingBox())!;
      expect(label.x).toBeGreaterThanOrEqual(box.x + box.width);
      expect(label.x + label.width).toBeLessThanOrEqual(width);
      expect(await scroller.evaluate((el) => el.scrollLeft)).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      return box;
    };
    const before = await onScreen();

    const saved = page.waitForResponse((r) => r.url().endsWith('/arrived') && r.request().method() === 'PUT');
    await tick.click();
    expect((await saved).status()).toBe(200);
    await expect(tick).toHaveAttribute('aria-pressed', 'true');
    await expect(tick).toHaveText(/^Prítomný\s*\d{1,2}:\d{2}$/);
    await expect(page.getByText('Prítomní 1 / 4')).toBeVisible();
    // The ticked button is as wide as before, so the names do not jump under the finger.
    expect((await onScreen()).width).toBeCloseTo(before.width, 0);

    await page.reload();
    await expect(tick).toHaveAttribute('aria-pressed', 'true');

    // ADM-003 AC6: the attendance filter on the real server.
    const filter = page.getByLabel('Filtrovať podľa prítomnosti');
    const table = page.getByRole('table', { name: 'Zoznam hráčov turnaja' });
    await filter.selectOption('present');
    await expect(table.getByRole('row')).toHaveCount(2);
    await filter.selectOption('missing');
    await expect(table.getByRole('row')).toHaveCount(4);
    await expect(row).toHaveCount(0);
    await filter.selectOption('');

    // A second tap takes the mark back.
    await tick.click();
    await expect(tick).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByText('Prítomní 0 / 4')).toBeVisible();
  });
});
