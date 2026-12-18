import { expect, test } from '@playwright/test';

// Runs in both projects of playwright.config.ts: phone (390x844) and TV (1920x1080). The server is answered by
// the route mock below; the page itself is the real SPA.

const UNKNOWN = 'e2e_personal_token_unknown_1';
const STORED = 'e2e_personal_token_stored_2';
const NOT_FOUND = JSON.stringify({ error: 'NOT_FOUND', code: 'NOT_FOUND' });

test('REG-003 AC4: an unknown link shows the neutral "link not valid" page and reveals nothing', async ({ page }) => {
  await page.route('**/api/public/t/e2e/player?*', async (route) => {
    await route.fulfill({ status: 404, contentType: 'application/json', body: NOT_FOUND });
  });

  await page.goto(`/t/e2e/player?token=${UNKNOWN}`);

  const heading = page.getByRole('heading', { name: 'Odkaz nie je platný' });
  await expect(heading).toBeVisible();
  await expect(page.getByText('Tento osobný odkaz nie je platný. Ak ešte nie si zaregistrovaný, naskenuj QR kód turnaja na mieste. Inak sa spýtaj organizátorov.')).toBeVisible();
  await expect(page.getByText(UNKNOWN)).toHaveCount(0);
  await expect(page.getByRole('link')).toHaveCount(0);
});

test('REG-003 AC4: a proxy 404 page (HTML, no NOT_FOUND code) shows the retry page and keeps the stored link', async ({ page }) => {
  await page.route('**/api/public/t/e2e/player?*', async (route) => {
    await route.fulfill({ status: 404, contentType: 'text/html', body: '<html><body>Not found</body></html>' });
  });
  await page.goto('/t/e2e/player');
  await page.evaluate((link) => localStorage.setItem('rally_player_link', link), `/player?token=${STORED}`);

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Stránku sa nepodarilo načítať' })).toBeVisible();
  await expect(page.getByText('Odkaz nie je platný')).toHaveCount(0);
  await expect(page.evaluate(() => localStorage.getItem('rally_player_link'))).resolves.toBe(`/player?token=${STORED}`);

  const retry = page.getByRole('button', { name: 'Skúsiť znova' });
  const box = await retry.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
});

test('REG-003 AC4: a stored link answered 404 is forgotten and the page does not loop', async ({ page }) => {
  let requests = 0;
  await page.route('**/api/public/t/e2e/player?*', async (route) => {
    requests += 1;
    await route.fulfill({ status: 404, contentType: 'application/json', body: NOT_FOUND });
  });
  await page.goto('/t/e2e/player');
  await page.evaluate((link) => localStorage.setItem('rally_player_link', link), `/player?token=${STORED}`);

  await page.reload();
  await expect(page).toHaveURL(new RegExp(`/player\\?token=${STORED}$`));
  await expect(page.getByRole('heading', { name: 'Odkaz nie je platný' })).toBeVisible();
  await expect(page.evaluate(() => localStorage.getItem('rally_player_link'))).resolves.toBeNull();

  // Settled on the neutral page: one redirect and one question to the server, no ping-pong.
  await page.waitForTimeout(300);
  expect(requests).toBeLessThanOrEqual(2);
  await expect(page).toHaveURL(new RegExp(`/player\\?token=${STORED}$`));
});

test('REG-003 AC4: a server failure shows "could not load" with a retry and keeps the stored link', async ({ page }) => {
  let attempts = 0;
  await page.route('**/api/public/t/e2e/player?*', async (route) => {
    attempts += 1;
    if (attempts === 1) {
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ code: 'INTERNAL_ERROR' }) });
      return;
    }
    await route.fulfill({ status: 404, contentType: 'application/json', body: NOT_FOUND });
  });
  await page.goto('/t/e2e/player');
  await page.evaluate((link) => localStorage.setItem('rally_player_link', link), `/player?token=${STORED}`);

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Stránku sa nepodarilo načítať' })).toBeVisible();
  await expect(page.getByText('Odkaz nie je platný')).toHaveCount(0);
  await expect(page.evaluate(() => localStorage.getItem('rally_player_link'))).resolves.toBe(`/player?token=${STORED}`);

  const retry = page.getByRole('button', { name: 'Skúsiť znova' });
  const box = await retry.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  await retry.click();

  await expect(page.getByRole('heading', { name: 'Odkaz nie je platný' })).toBeVisible();
  await expect(page.evaluate(() => localStorage.getItem('rally_player_link'))).resolves.toBeNull();
});
