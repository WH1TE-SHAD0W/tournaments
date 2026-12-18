import { expect, test } from '@playwright/test';

test('REG-003 AC1: stores personal link in localStorage and reads it on confirmation and /player', async ({
  page,
}) => {
  const token = 'e2e_personal_token_1234';
  const expectedPath = `/t/e2e/player?token=${token}`;

  await page.route('**/api/public/t/e2e/tournament', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29' }),
    });
  });

  await page.route('https://challenges.cloudflare.com/turnstile/**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/javascript',
      body: `window.turnstile = { render: function(_c, opts) { opts.callback('mock-cf-token'); return 'w1'; }, reset: function() {} };`,
    });
  });

  await page.route('**/api/public/t/e2e/register', async (route) => {
    if (route.request().method() === 'POST') {
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          player: { id: 'player-e2e-1', name: 'Jakub Kováč', divisionId: null },
          personalToken: token,
        }),
      });
      return;
    }
    await route.continue();
  });

  // 1. Register and land on confirmation page with stored link
  await page.goto('/t/e2e/register');
  await page.locator('#player-name').fill('Jakub Kováč');
  await page.locator('#player-age').fill('25');
  await page.locator('#player-sex').selectOption('Muž');
  await page.locator('button[type="submit"]').click();

  await expect(page).toHaveURL(/\/register\/confirmation$/);
  await expect(page.locator('code')).toContainText(expectedPath);
  await expect(page.locator('svg[aria-label]')).toBeVisible();

  const storedLink = await page.evaluate(() => localStorage.getItem('rally_player_link:e2e'));
  expect(storedLink).toBe(expectedPath);

  // 2. Confirmation page without token param reads from localStorage
  await page.goto('/t/e2e/register/confirmation');
  await expect(page.locator('code')).toContainText(expectedPath);

  // 3. /player without ?token= reads stored link from localStorage and resolves ?token=
  await page.goto('/t/e2e/player');
  await expect(page).toHaveURL(new RegExp(`/t/e2e/player\\?token=${token}$`));
});
