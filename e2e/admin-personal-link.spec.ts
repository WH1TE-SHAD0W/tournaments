import { expect as baseExpect, test, type Locator, type Page } from '@playwright/test';
import { signInAdminPage, startSweepStack, SWEEP_PLAYER_NAMES, type SweepStack } from './route-sweep';

// REG-007 items 8, 9 and 13 (#1632, #1643): the player's personal link at the desk, at phone (390x844) and TV (1920x1080) size, on
// the real server (route sweep stack, #733). Names are synthetic (docs/05-slovak.md).
const expect = baseExpect.configure({ timeout: 15000 });

/** The dialog shows the link and its QR code whole on the screen, with buttons a finger can hit. Returns the link. */
async function linkOf(page: Page, dialog: Locator): Promise<string> {
  const { width, height } = page.viewportSize()!;
  const parts = [dialog.getByRole('img', { name: 'QR kód s osobným odkazom hráča' }), dialog.locator('code'), dialog.getByRole('button', { name: 'Kopírovať odkaz' }), dialog.getByRole('button', { name: 'Hotovo' })];
  for (const part of parts) {
    await expect(part).toBeVisible();
    const box = (await part.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(height);
  }
  for (const button of parts.slice(2)) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  return (await dialog.locator('code').textContent())!;
}

test.describe('REG-007: the personal link at the desk, on the real server', () => {
  let stack: SweepStack;

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });

  test.afterAll(async () => {
    await stack?.stop();
  });

  test('REG-007 AC8, AC9, AC13: the admin adds a player and sees the link with its QR code; "Odkaz a QR" shows it again; "Nový odkaz" replaces it', async ({ page, browser }) => {
    const web = stack.fixture.web;
    await signInAdminPage(page, web);
    await page.goto(`${web}/admin/t/current/players`);
    await page.getByRole('button', { name: 'Pridať hráča' }).click();
    const form = page.locator('form.admin-form-grid');
    await form.getByLabel(/^Meno a priezvisko/).fill('Zuzana Bieliková');
    await form.getByLabel(/^Vek/).fill('28');
    await form.getByLabel(/^Pohlavie/).selectOption('F');
    await form.getByRole('button', { name: 'Pridať hráča' }).click();

    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Osobný odkaz hráča Zuzana Bieliková' })).toBeVisible();
    const first = await linkOf(page, dialog);
    expect(new URL(first).pathname).toBe('/t/current/player');
    await dialog.getByRole('button', { name: 'Hotovo' }).click();
    await expect(dialog).toHaveCount(0);

    // The player's own phone opens the link.
    const phone = await (await browser.newContext()).newPage();
    await phone.goto(first);
    await expect(phone.getByText('Zuzana Bieliková').first()).toBeVisible();

    // The desk shows the same link again, also after a reload, and it keeps working.
    await page.goto(`${web}/admin/t/current/players`);
    await page.getByRole('button', { name: 'Odkaz a QR hráča Zuzana Bieliková' }).click();
    expect((await linkOf(page, dialog)) === first).toBe(true);
    await dialog.getByRole('button', { name: 'Hotovo' }).click();

    await page.getByRole('button', { name: 'Nový odkaz pre hráča Zuzana Bieliková' }).click();
    await expect(dialog.getByText(/^Starý odkaz prestane fungovať\./)).toBeVisible();
    await dialog.getByRole('button', { name: 'Vytvoriť nový odkaz' }).click();
    await expect(dialog.getByRole('heading', { name: 'Osobný odkaz hráča Zuzana Bieliková' })).toBeVisible();
    const second = await linkOf(page, dialog);
    expect(second === first).toBe(false);
    // The admin's browser keeps neither link (item 8).
    const kept = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
    for (const link of [first, second]) expect(kept.includes(new URL(link).searchParams.get('token')!)).toBe(false);

    const stranger = await (await browser.newContext()).newPage();
    await stranger.goto(first);
    await expect(stranger.getByText(/Tento osobný odkaz nie je platný/)).toBeVisible();
    const again = await (await browser.newContext()).newPage();
    await again.goto(second);
    await expect(again.getByText('Zuzana Bieliková').first()).toBeVisible();
    await Promise.all([phone, stranger, again].map((p) => p.context().close()));
  });

  test('REG-007 AC9, AC13: the row actions are 44 px buttons for a player who was already in the list', async ({ page }) => {
    const web = stack.fixture.web;
    await signInAdminPage(page, web);
    await page.goto(`${web}/admin/t/current/players`);
    for (const label of ['Nový odkaz pre hráča', 'Odkaz a QR hráča']) {
      const button = page.getByRole('button', { name: `${label} ${SWEEP_PLAYER_NAMES[0]!}` });
      await button.scrollIntoViewIfNeeded();
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
  });
});
