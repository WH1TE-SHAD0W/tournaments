import { expect, test } from '@playwright/test';

// REG-002 AC1: with both optional contact fields on, the form fits a phone and shows them as optional.
test('REG-002 AC1: phone and email show as optional fields at 390 x 844 without overflowing', async ({ page }) => {
  await page.route('**/api/public/t/e2e/tournament', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29' }) }),
  );
  await page.route('https://challenges.cloudflare.com/turnstile/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/javascript', body: `window.turnstile = { render: function(_c, o) { o.callback('mock-cf-token'); return 'w1'; }, reset: function() {} };` }),
  );
  await page.route((url) => url.pathname === '/api/public/t/e2e/register', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ open: true, valid: true, fields: { phone: true, email: true } }) }),
  );

  await page.goto('/t/e2e/register?t=e2e-key-not-real');
  const phone = page.getByLabel('Telefón');
  const email = page.getByLabel('E-mail');
  await expect(phone).toBeVisible();
  await expect(email).toBeVisible();
  await expect(phone).toHaveAttribute('type', 'tel');
  await expect(email).toHaveAttribute('type', 'email');
  await expect(page.getByText('NEPOVINNÉ', { exact: true })).toHaveCount(2);

  await phone.fill('abc');
  await page.getByLabel('Meno a priezvisko').fill('Jakub Kováč');
  await page.getByLabel('Vek').fill('24');
  await page.getByLabel('Pohlavie').selectOption('Muž');
  await page.getByRole('button', { name: 'Prihlásiť do žrebu' }).click();
  await expect(page.getByText('Zadajte telefón so 6 až 20 znakmi')).toBeVisible();
  await expect(phone).toHaveValue('abc');

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
