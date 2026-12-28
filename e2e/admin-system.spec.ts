import { readFileSync } from 'node:fs';
import { expect as baseExpect, test, type Page } from '@playwright/test';
import { signInAdminPage, startSweepStack, SWEEP_PLAYER_NAMES, sweepSql, type SweepStack } from './route-sweep';

// ADM-023 (#1649): the full copy of the database and its import, at phone (390x844) and TV (1920x1080) size, on the real
// server with a database of its own (route sweep stack, #733), because an import replaces all of it.
const expect = baseExpect.configure({ timeout: 15000 });

const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe('ADM-023: the "Systém" section, on the real server', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: SweepStack;

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });

  test.afterAll(async () => {
    await stack?.stop();
  });

  test('ADM-023 AC1, AC2, AC3, AC7: a copy is downloaded during a match; once nothing is played it brings the data back', async ({ page }) => {
    const web = stack.fixture.web;
    const name = SWEEP_PLAYER_NAMES[1]!;
    await signInAdminPage(page, web);
    await page.goto(`${web}/admin`);
    await page.getByRole('navigation', { name: 'Časti správy turnaja' }).getByRole('link', { name: 'Systém' }).first().click();
    await expect(page).toHaveURL(/\/admin\/system$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Systém' })).toBeVisible();

    // The stack's match is being played: no import, but the copy works.
    await expect(page.getByText('Obnoviť sa teraz nedá: práve sa hrá 1 zápas.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Vybrať zálohu' })).toBeDisabled();
    const now = page.getByRole('button', { name: 'Záloha teraz' });
    expect((await now.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await fits(page)).toBeLessThanOrEqual(0);
    const [during] = await Promise.all([page.waitForEvent('download'), now.click()]);
    expect(during.suggestedFilename()).toMatch(/^choppa-\d{8}T\d{6}Z\.dump$/);
    await expect(page.getByText('Záloha je stiahnutá.')).toBeVisible();
    const list = page.getByRole('list', { name: 'Posledné zálohy a obnovenia' }).getByRole('listitem');
    await expect(list).toHaveCount(1);

    await sweepSql(stack, "UPDATE matches SET status = 'cancelled' WHERE status = 'in_play'");
    await page.reload();
    await expect(page.getByRole('button', { name: 'Vybrať zálohu' })).toBeEnabled();
    const [download] = await Promise.all([page.waitForEvent('download'), now.click()]);
    const buffer = readFileSync(await download.path());
    await expect(list).toHaveCount(2);
    await sweepSql(stack, 'UPDATE players SET name = $1 WHERE name = $2', ['Iné Meno', name]);

    await page.getByLabel('Súbor zálohy').setInputFiles({ name: 'zaloha.dump', mimeType: 'application/octet-stream', buffer });
    const dialog = page.getByRole('dialog', { name: 'Nahradiť celú databázu?' });
    await expect(dialog).toBeVisible();
    const confirm = dialog.getByRole('button', { name: 'Obnoviť databázu' });
    await expect(confirm).toBeDisabled();
    await dialog.getByRole('textbox').fill('OBNOVIŤ');
    await confirm.scrollIntoViewIfNeeded();
    expect(await fits(page)).toBeLessThanOrEqual(0);
    const safety = page.waitForEvent('download');
    await confirm.click();
    await safety;
    await expect(page.getByText('Databáza je obnovená zo zálohy.')).toBeVisible();
    // Two copies, the safety copy and the import; the admin is still signed in and sees the name from the copy.
    await expect(list).toHaveCount(4);
    await expect(list.first()).toContainText('Obnovenie zo zálohy');
    await page.goto(`${web}/admin/t/current/players`);
    await expect(page.getByRole('row', { name: new RegExp(name) })).toBeVisible();
    await expect(page.getByText('Iné Meno')).toHaveCount(0);
  });
});
