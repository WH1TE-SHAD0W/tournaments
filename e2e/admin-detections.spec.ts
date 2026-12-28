import { randomUUID } from 'node:crypto';
import { expect as baseExpect, test } from '@playwright/test';
import { signInAdminPage, startSweepStack, type SweepStack } from './route-sweep';

// DET-006, DET-011 (#1662) at phone (390x844) and TV (1920x1080) size, WebKit: the section "Detekcie" after "Hráči".
// Nothing of our own server is faked (#733): the route sweep's stack runs the real server against a fresh, migrated
// Postgres database. What a found person shows is covered by `DetectionsScreen.test.tsx`: no test calls the SSTZ.
// Names are synthetic (docs/05-slovak.md).

const expect = baseExpect.configure({ timeout: 15000 });

test.describe('DET-006: the Detekcie section', () => {
  let stack: SweepStack;

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });

  test.afterAll(async () => {
    await stack?.stop();
  });

  test('DET-006 AC1, AC8, AC9, DET-007 AC1, AC7, DET-011 AC5: the section follows "Hráči", finds anyone by search, fits a phone and has the switch', async ({ page }) => {
    const web = stack.fixture.web;
    await signInAdminPage(page, web);
    const added = await page.context().request.post(`${web}/api/admin/players`, {
      headers: { 'x-request-id': randomUUID(), origin: web },
      data: { name: 'Ján Vlček', age: 36, sex: 'M' },
    });
    expect(added.status()).toBeLessThan(300);
    await page.goto(`${web}/admin/t/current/detections`);

    await expect(page.getByRole('heading', { level: 1, name: 'Detekcie' })).toBeVisible();
    await page.getByRole('searchbox').fill('vlcek');
    await expect(page.getByRole('rowheader', { name: /Ján Vlček/ })).toBeVisible();

    const links = await page.locator('.admin-navigation, .admin-mobile-nav').filter({ visible: true }).locator('a').allTextContents();
    expect(links.indexOf('Detekcie')).toBe(links.indexOf('Hráči') + 1);

    // AC8: no sideways scroll of the page, and every button, switch, field and link is at least 44 px tall.
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    for (const control of await page.locator('.detection-screen').locator('button, a, .detection-switch, .admin-search, select').all()) {
      const box = await control.boundingBox();
      if (box) expect(box.height).toBeGreaterThanOrEqual(43.5);
    }

    // DET-007 items 1 and 7: the players list has the column "Overenie SSTZ", and a tap opens the player here.
    await page.goto(`${web}/admin/t/current/players`);
    const row = page.getByRole('row').filter({ hasText: 'Ján Vlček' });
    await expect(page.getByRole('columnheader', { name: 'OVERENIE SSTZ' })).toBeVisible();
    const value = row.locator('.admin-sstz-value');
    expect((await value.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
    await value.click();
    await expect(page).toHaveURL(/\/detections\?player=/);
    await expect(page.getByRole('rowheader', { name: /Ján Vlček/ })).toBeVisible();
    await page.getByRole('button', { name: 'Zobraziť všetkých hráčov' }).click();
    await expect(page).toHaveURL(/\/detections$/);

    const check = page.getByRole('switch', { name: 'Overovanie zapnuté' });
    await expect(check).toBeChecked();
    await check.click();
    await expect(page.getByText(/Overovanie je pre tento turnaj vypnuté/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Spustiť teraz' })).toBeDisabled();
  });
});
