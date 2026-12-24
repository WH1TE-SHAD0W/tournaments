import { expect as baseExpect, test } from '@playwright/test';
import { signInAdminPage, startSweepStack, type SweepStack } from './route-sweep';

// #1491: the support panel on the setup screen (SPN-011), at phone (390x844) and TV (1920x1080) size, against the real
// server and a fresh, migrated database. A published example IBAN and an invented recipient, never a real account.

const expect = baseExpect.configure({ timeout: 15000 });

test.describe('SPN-011: the support panel', () => {
  let stack: SweepStack;

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });
  test.afterAll(async () => {
    await stack?.stop();
  });

  test('SPN-011 AC1, AC3, AC6: the details are saved and switched on, the preview is drawn and the panel fits', async ({ page }) => {
    await signInAdminPage(page, stack.fixture.web);
    await page.goto(`${stack.fixture.web}/admin/t/current/setup`);
    const panel = page.getByRole('region', { name: 'Podpora', exact: true });
    await panel.getByLabel('IBAN', { exact: true }).fill('sk31 1200 0000 1987 4263 7541');
    await panel.getByLabel('Meno príjemcu').fill('Klub Príklad');
    await expect(panel.getByRole('img', { name: 'QR kód na platbu prevodom' })).toBeVisible();
    await panel.getByRole('checkbox').check();
    await panel.getByRole('button', { name: 'Uložiť podporu' }).click();
    await expect(panel.getByText('Podpora je uložená.')).toBeVisible();

    await page.reload();
    await expect(panel.getByRole('checkbox')).toBeChecked();
    await expect(panel.getByLabel('IBAN', { exact: true })).toHaveValue('SK3112000000198742637541');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    for (const control of [panel.getByLabel('IBAN', { exact: true }), panel.getByRole('button', { name: 'Uložiť podporu' })]) {
      expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    // The switch's box stands beside its label, on one row.
    const box = (await panel.getByRole('checkbox').boundingBox())!;
    const label = (await panel.getByText('Zobraziť podporu na verejnej stránke a na TV').boundingBox())!;
    expect(label.x).toBeGreaterThan(box.x + box.width);
    expect(label.y).toBeLessThan(box.y + box.height);
  });
});
