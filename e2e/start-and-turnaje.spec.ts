import { expect, test } from '@playwright/test';

/**
 * DSH-008 and DSH-009 at phone and TV size (WebKit). The API answers are stubbed: this spec checks the
 * pages, the server side is tested in apps/server (tournaments.test.ts).
 */
test.beforeEach(async ({ page }) => {
  await page.route('**/api/config', (route) => route.fulfill({ json: { turnstileSiteKey: null, sentryDsn: null } }));
});

test('DSH-008 AC1, AC2, AC3: / is the start page with links to /turnaje and the organisers\' sign-in', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Turnaje v stolnom tenise na jednom mieste' })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('.showcase').getByRole('link', { name: 'Pre organizátorov' })).toHaveAttribute('href', '/admin/sign-in');
  await page.getByRole('link', { name: 'Zoznam turnajov' }).click();
  await expect(page).toHaveURL(/\/turnaje$/);
  expect(errors).toEqual([]);
});

test('DSH-009 AC1, AC2: /turnaje lists name, venue and date and each row opens /t/<id>/tables', async ({ page }) => {
  await page.route('**/api/public/tournaments', (route) => route.fulfill({ json: { tournaments: [
    { id: 'abcde12345', name: 'Vianočný turnaj', venue: 'Žilina', date: '2026-12-29' },
    { id: 'fghij67890', name: 'Jesenný pohár', venue: 'Košice', date: '2026-10-10' },
  ] } }));
  await page.goto('/turnaje');
  const row = page.getByRole('link', { name: 'Otvoriť turnaj Vianočný turnaj' });
  await expect(row).toBeVisible();
  await expect(row).toHaveAttribute('href', '/t/abcde12345/tables');
  await expect(row).toContainText('Žilina');
  await expect(row).toContainText('29. 12. 2026');
  await expect(page.getByRole('link', { name: /^Otvoriť turnaj/ })).toHaveCount(2);
});

test('DSH-009 AC4: /turnaje with no tournament says there are none', async ({ page }) => {
  await page.route('**/api/public/tournaments', (route) => route.fulfill({ json: { tournaments: [] } }));
  await page.goto('/turnaje');
  await expect(page.getByText('Zatiaľ tu nie sú žiadne turnaje.')).toBeVisible();
});
