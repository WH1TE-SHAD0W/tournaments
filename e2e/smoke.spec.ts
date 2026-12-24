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
  // `/t/e2e/tables` opens the public tables tab, whose header reads the tournament (`/` is the start page, DSH-008). Answer it too, or the dev
  // proxy's 500 (no API server here) lands in the console at a random moment.
  await page.route('**/api/public/t/e2e/tournament', (route) =>
    route.fulfill({ json: { name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] } }),
  );
  // The tournament's site first asks whether the tournament exists (DSH-010).
  await page.route('**/api/public/tournaments/e2e', (route) =>
    route.fulfill({ json: { id: 'e2e', name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29' } }),
  );
  // The header asks once whether an admin is signed in (DSH-012 item 8, #1226): signed out.
  await page.route('**/api/auth/get-session', (route) => route.fulfill({ json: null }));
  // The Tables tab (DSH-002) reads every table at start-up; with no tables there is nothing more to load.
  await page.route(/\/api\/public\/t\/e2e\/tables(\?|$)/, (route) => route.fulfill({ json: { tables: [] } }));

  // Every tab but Hráč ends with the sponsors card (SPN-007), which reads the sponsors at start-up; none here.
  await page.route('**/api/public/t/e2e/sponsors', (route) => route.fulfill({ json: { sponsors: [] } }));

  // The progress card above the tabs (DSH-016) reads its numbers at start-up.
  await page.route('**/api/public/t/e2e/progress', (route) =>
    route.fulfill({ json: { presentPlayers: 0, playingPlayers: 0, playedMatches: 0, totalMatches: 0, playoffsPending: false } }),
  );

  const response = await page.goto('/t/e2e/tables');
  expect(response?.ok()).toBe(true);

  await expect(page.locator('#root')).toBeAttached();
  await expect(page.locator('#root > *')).toHaveCount(1);
  // The header shows the answer, so every start-up request has settled before the console is checked.
  await expect(page.getByRole('heading', { level: 1, name: 'Rally Open' })).toBeVisible();

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
