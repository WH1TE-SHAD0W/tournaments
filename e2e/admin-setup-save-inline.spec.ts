import { expect as baseExpect, test, type Page } from '@playwright/test';
import { signInAdminPage, startSweepStack, type SweepStack } from './route-sweep';

// ADM-002 item 1 Default (#1407): a save on the setup screen confirms inside its own panel; the page does not scroll and
// the focus stays on the save button. Nothing of our own server is faked (#733): the route sweep's stack runs the real
// server against a fresh, migrated Postgres database seeded with one tournament (`current`).

const expect = baseExpect.configure({ timeout: 15000 });
const SETUP = '/admin/t/current/setup';

const panel = (page: Page, name: string) => page.locator(`section.admin-panel[aria-label="${name}"]`);
const scrollTop = (page: Page) => page.evaluate(() => Math.round(window.scrollY));

test.describe('setup panel saves', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: SweepStack;

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });

  test.afterAll(async () => {
    await stack?.stop();
  });

  test('ADM-002 AC1 Default: saving a panel in the middle keeps the scroll position and the focus, and confirms in the panel', async ({
    page,
  }) => {
    await signInAdminPage(page, stack.fixture.web);
    await page.goto(`${stack.fixture.web}${SETUP}`);
    const registration = panel(page, 'Nastavenie registrácie');
    await expect(registration).toBeVisible();
    // The last panel's list is on screen, so nothing below or above grows while the test scrolls.
    await expect(page.locator('.admin-setup-divisions')).toContainText('Muži 18–35');

    const save = registration.locator('button[type="submit"]');
    await registration.getByRole('checkbox').first().click();
    await save.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await save.focus();
    const before = await scrollTop(page);
    expect(before).toBeGreaterThan(200);

    await page.keyboard.press('Enter');
    const message = registration.getByText('Nastavenie registrácie je uložené.');
    await expect(message).toBeInViewport();
    await expect(save).toBeFocused();
    expect(await scrollTop(page)).toBe(before);

    // It goes away by itself, still without moving the page.
    await expect(message).toHaveCount(0);
    expect(await scrollTop(page)).toBe(before);
    await expect(save).toBeFocused();

    // The same by pointer: nothing changed since, so the panel says so in the same place.
    await save.click();
    await expect(registration.getByRole('status')).not.toBeEmpty();
    expect(await scrollTop(page)).toBe(before);
  });
});
