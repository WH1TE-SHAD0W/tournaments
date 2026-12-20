import { expect, test } from '@playwright/test';

/**
 * PLT-012 item 4 (#1290): the app is branded Choppa, with the traced logo in the header and the icon set served,
 * at phone (390×844) and TV (1920×1080) size, against the real server.
 */

test('PLT-012 AC4: the header shows the Choppa logo and name, and the tab title is Choppa', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle(/Choppa/);
  const brand = page.locator('.brand').first();
  await expect(brand).toContainText('CHOPPA');
  await expect(brand).not.toContainText(/rally|pohár/i);
  const logo = brand.locator('svg[data-brand-logo]');
  await expect(logo).toBeVisible();
  const box = await logo.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(20);
  expect(box!.width).toBeLessThanOrEqual(32);
});

test('PLT-012 AC4: favicon.svg, favicon.ico, the apple-touch-icon, the manifest and its icons all resolve', async ({ request }) => {
  for (const path of ['/favicon.svg', '/favicon.ico', '/apple-touch-icon.png']) {
    expect((await request.get(path)).status(), path).toBe(200);
  }
  const manifest = await request.get('/manifest.webmanifest');
  expect(manifest.status()).toBe(200);
  const body = (await manifest.json()) as { name: string; short_name: string; icons: Array<{ src: string }> };
  expect(body.name).toBe('Choppa');
  expect(body.short_name).toBe('Choppa');
  expect(body.icons.length).toBe(3);
  for (const icon of body.icons) {
    const response = await request.get(icon.src);
    expect(response.status(), icon.src).toBe(200);
    expect(response.headers()['content-type'], icon.src).toContain('image/png');
  }
});
