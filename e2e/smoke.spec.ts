import { expect, test } from '@playwright/test';

test('PLT-009 AC2: app renders at phone and TV WebKit viewports without errors', async ({
  page,
}, testInfo) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  const expectedViewport =
    testInfo.project.name === 'phone-webkit'
      ? { width: 390, height: 844 }
      : { width: 1920, height: 1080 };
  expect(page.viewportSize()).toEqual(expectedViewport);

  // The app asks for its public config at start-up; there is no server behind this page.
  await page.route('**/api/config', (route) =>
    route.fulfill({ json: { turnstileSiteKey: null, sentryDsn: null } }),
  );

  const response = await page.goto('/');
  expect(response?.ok()).toBe(true);

  await expect(page.locator('#root')).toBeAttached();
  await expect(page.locator('#root > *')).toHaveCount(1);

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
