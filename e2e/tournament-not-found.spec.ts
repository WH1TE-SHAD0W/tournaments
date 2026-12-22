import { expect, test } from '@playwright/test';

/**
 * DSH-010 at phone and TV size: a `/t/<id>/…` address whose tournament the server does not know shows the
 * not-found screen, with nothing of any tournament on it, and links to `/turnaje`. The API answers are
 * stubbed; the server side is tested in apps/server.
 */
test.beforeEach(async ({ page }) => {
  await page.route('**/api/config', (route) => route.fulfill({ json: { turnstileSiteKey: null, sentryDsn: null } }));
});

for (const path of ['tables', 'tv', 'referee/pin', 'register']) {
  test(`DSH-010 AC1, AC3: /t/<unknown id>/${path} shows the not-found screen with a link to /turnaje`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    const asked: string[] = [];
    await page.route('**/api/public/**', (route) => {
      asked.push(new URL(route.request().url()).pathname);
      return route.fulfill({ status: 404, json: { code: 'NOT_FOUND' } });
    });
    await page.goto(`/t/nenajdeny1/${path}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Turnaj sa nenašiel' })).toBeVisible();
    const list = page.getByRole('link', { name: 'Zoznam turnajov' });
    await expect(list).toHaveAttribute('href', '/turnaje');
    // Nothing of a tournament's own site is rendered: no tournament header or tabs, no TV, no PIN pad, no form.
    await expect(page.locator('.main-nav, .tabs-row, [data-sign-in], main.tv-mode, form, input')).toHaveCount(0);
    expect(asked).toContain('/api/public/tournaments/nenajdeny1');
    await list.click();
    await expect(page).toHaveURL(/\/turnaje$/);
    expect(errors).toEqual([]);
  });
}

test('DSH-010 AC2: a tournament the server knows opens its site, not the not-found screen', async ({ page }) => {
  await page.route('**/api/public/tournaments/archivny01', (route) =>
    route.fulfill({ json: { id: 'archivny01', name: 'Jesenný pohár', venue: 'Košice', date: '2026-10-10', status: 'Archived' } }),
  );
  await page.route('**/api/public/t/archivny01/tournament', (route) =>
    route.fulfill({ json: { name: 'Jesenný pohár', venue: 'Košice', date: '2026-10-10', divisions: [] } }),
  );
  await page.route(/\/api\/public\/t\/archivny01\/tables(\?|$)/, (route) => route.fulfill({ json: { tables: [] } }));
  await page.goto('/t/archivny01/tables');
  await expect(page.getByRole('heading', { level: 1, name: 'Jesenný pohár' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Turnaj sa nenašiel' })).toHaveCount(0);
});
