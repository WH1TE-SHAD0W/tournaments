import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type Route } from '@playwright/test';

// Runs in both projects of playwright.config.ts: phone (390x844) and TV (1920x1080). The server is answered by
// the route mock below; the page itself is the real SPA.
//
// Each test has its own made-up tokens (#1338), and every check of the stored link polls the page's own state instead
// of reading it once or sleeping. The dev server runs React in StrictMode, so the page's first request for a token can
// be aborted by the page itself before the mock answers; `answer` lets such a request go instead of failing the test.

const NOT_FOUND = JSON.stringify({ error: 'NOT_FOUND', code: 'NOT_FOUND' });
const token = (kind: string) => `e2e_personal_token_${kind}_${randomUUID().replace(/-/g, '')}`;
const storedLink = (page: Page) => page.evaluate(() => localStorage.getItem('rally_player_link'));

/** Fulfils a mocked request; a request the page aborted meanwhile (StrictMode's first effect run) is let go. */
async function answer(route: Route, response: { status: number; contentType: string; body: string }) {
  await route.fulfill(response).catch((error: unknown) => {
    if (route.request().failure() === null && !String(error).includes('aborted')) throw error;
  });
}

test('REG-003 AC4: an unknown link shows the neutral "link not valid" page and reveals nothing', async ({ page }) => {
  const UNKNOWN = token('unknown');
  await page.route('**/api/public/t/e2e/player?*', async (route) => {
    await answer(route, { status: 404, contentType: 'application/json', body: NOT_FOUND });
  });

  await page.goto(`/t/e2e/player?token=${UNKNOWN}`);

  const heading = page.getByRole('heading', { name: 'Odkaz nie je platný' });
  await expect(heading).toBeVisible();
  await expect(page.getByText('Tento osobný odkaz nie je platný. Ak ešte nie si zaregistrovaný, naskenuj QR kód turnaja na mieste. Inak sa spýtaj organizátorov.')).toBeVisible();
  await expect(page.getByText(UNKNOWN)).toHaveCount(0);
  await expect(page.getByRole('link')).toHaveCount(0);
});

test('REG-003 AC4: a proxy 404 page (HTML, no NOT_FOUND code) shows the retry page and keeps the stored link', async ({ page }) => {
  const STORED = token('stored');
  await page.route('**/api/public/t/e2e/player?*', async (route) => {
    await answer(route, { status: 404, contentType: 'text/html', body: '<html><body>Not found</body></html>' });
  });
  await page.goto('/t/e2e/player');
  await page.evaluate((link) => localStorage.setItem('rally_player_link', link), `/player?token=${STORED}`);

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Stránku sa nepodarilo načítať' })).toBeVisible();
  await expect(page.getByText('Odkaz nie je platný')).toHaveCount(0);
  await expect.poll(() => storedLink(page)).toBe(`/player?token=${STORED}`);

  const retry = page.getByRole('button', { name: 'Skúsiť znova' });
  const box = await retry.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
});

test('REG-003 AC4: a stored link answered 404 is forgotten and the page does not loop', async ({ page }) => {
  const STORED = token('stored');
  let requests = 0;
  await page.route('**/api/public/t/e2e/player?*', async (route) => {
    requests += 1;
    await answer(route, { status: 404, contentType: 'application/json', body: NOT_FOUND });
  });
  await page.goto('/t/e2e/player');
  await page.evaluate((link) => localStorage.setItem('rally_player_link', link), `/player?token=${STORED}`);

  await page.reload();
  await expect(page).toHaveURL(new RegExp(`/player\\?token=${STORED}$`));
  await expect(page.getByRole('heading', { name: 'Odkaz nie je platný' })).toBeVisible();
  await expect.poll(() => storedLink(page)).toBeNull();

  // Settled on the neutral page: one redirect and one question to the server (two with StrictMode's aborted first
  // run), no ping-pong. "Settled" is the page's own state: no request for half a second (networkidle), not a sleep.
  await page.waitForLoadState('networkidle');
  expect(requests).toBeGreaterThanOrEqual(1);
  expect(requests).toBeLessThanOrEqual(2);
  await expect(page).toHaveURL(new RegExp(`/player\\?token=${STORED}$`));
});

test('REG-003 AC4: a server failure shows "could not load" with a retry and keeps the stored link', async ({ page }) => {
  const STORED = token('stored');
  // The server fails until the retry button is pressed, then answers NOT_FOUND: keyed on the click, not on a count of
  // requests (StrictMode may send the first one twice).
  let retried = false;
  await page.route('**/api/public/t/e2e/player?*', async (route) => {
    if (!retried) {
      await answer(route, { status: 503, contentType: 'application/json', body: JSON.stringify({ code: 'INTERNAL_ERROR' }) });
      return;
    }
    await answer(route, { status: 404, contentType: 'application/json', body: NOT_FOUND });
  });
  await page.goto('/t/e2e/player');
  await page.evaluate((link) => localStorage.setItem('rally_player_link', link), `/player?token=${STORED}`);

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Stránku sa nepodarilo načítať' })).toBeVisible();
  await expect(page.getByText('Odkaz nie je platný')).toHaveCount(0);
  await expect.poll(() => storedLink(page)).toBe(`/player?token=${STORED}`);

  const retry = page.getByRole('button', { name: 'Skúsiť znova' });
  const box = await retry.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  retried = true;
  await retry.click();

  await expect(page.getByRole('heading', { name: 'Odkaz nie je platný' })).toBeVisible();
  await expect.poll(() => storedLink(page)).toBeNull();
});
