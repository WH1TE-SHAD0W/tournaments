import { randomUUID } from 'node:crypto';
import { expect as baseExpect, test, type APIRequestContext, type Page } from '@playwright/test';
import { signInAdminPage, startSweepStack, SWEEP_PLAYER_NAMES, type SweepStack } from './route-sweep';

// Club players (ADM-018, #1323) at phone (390x844) and TV (1920x1080) size, WebKit. Nothing of our own server is faked
// (#733): the route sweep's stack runs the real server against a fresh, migrated Postgres database with one division
// "Muži 18–35" of four players, started and locked, with one match in play. The refusal after a confirmed bracket is a component test (ClubToggle.test.tsx).
// Names are synthetic (docs/05-slovak.md).
const expect = baseExpect.configure({ timeout: 15000 });

async function admin(api: APIRequestContext, web: string, method: 'GET' | 'POST' | 'PUT', path: string, data?: unknown) {
  const res = await api.fetch(`${web}/api/admin${path}`, { method, headers: { 'x-request-id': randomUUID(), origin: web }, data });
  expect(res.status(), `${method} ${path}: ${await res.text()}`).toBeLessThan(300);
  return res.json();
}

const idOf = async (api: APIRequestContext, web: string, name: string): Promise<string> =>
  ((await admin(api, web, 'GET', '/players')) as { players: Array<{ id: string; name: string }> }).players.find((p) => p.name === name)!.id;

test.describe('ADM-018: club players on the real server', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: SweepStack;

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });

  test.afterAll(async () => {
    await stack?.stop();
  });

  test('ADM-018 AC1, ADM-022 AC1: the admin sets Klub and Off from the players list, the server stores it, and SSTZ asks first', async ({ page }) => {
    const web = stack.fixture.web;
    await signInAdminPage(page, web);
    const name = SWEEP_PLAYER_NAMES[3]!;
    await page.goto(`${web}/admin/t/current/players`);
    const row = page.getByRole('row', { name: new RegExp(name) });
    const toggle = row.getByRole('button', { name: `Klub: ${name}` });
    const off = row.getByRole('button', { name: `Off: ${name}` });
    await expect(off).toHaveAttribute('aria-pressed', 'true');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect((await toggle.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    const saved = page.waitForResponse((r) => r.url().endsWith('/state') && r.request().method() === 'PUT');
    await toggle.click();
    expect((await saved).status()).toBe(200);
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    const api = page.context().request;
    const listed = ((await admin(api, web, 'GET', '/players')) as { players: Array<{ name: string; clubPlayer: boolean }> }).players;
    expect(listed.find((p) => p.name === name)!.clubPlayer).toBe(true);
    await off.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    // The player is in a category: the change of pool says what is lost, and Zrušiť leaves everything as it was.
    await row.getByRole('button', { name: `SSTZ: ${name}` }).click();
    await expect(row.getByText('Hráč opustí svoju kategóriu a skupinu')).toBeVisible();
    for (const button of ['Zmeniť na SSTZ', 'Zrušiť']) expect((await row.getByRole('button', { name: button }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await row.getByRole('button', { name: 'Zrušiť' }).click();
    await expect(off).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });

  test('DSH-004 AC3 / PRV-001 AC5: the public Groups tab marks the club player MIMO POSTUPU and never shows "klub"', async ({ page }) => {
    const web = stack.fixture.web;
    await signInAdminPage(page, web);
    const api = page.context().request;
    const club = SWEEP_PLAYER_NAMES[0]!;
    await admin(api, web, 'PUT', `/players/${await idOf(api, web, club)}/club-player`, { clubPlayer: true });
    // The sweep stack has already started and locked its division, so its group is public; the mark is allowed until
    // the bracket is confirmed (ADM-018 Default).
    const standings = await (await api.get(`${web}/api/public/standings`)).text();
    expect(standings).not.toMatch(/club/i);

    const viewer: Page = await page.context().browser()!.newPage({ viewport: page.viewportSize()! });
    try {
      await viewer.goto(`${web}/t/current/groups`);
      const rows = viewer.locator('.group-card').first().locator('.standings-row');
      await expect(rows).toHaveCount(4, { timeout: 30_000 });
      const marked = rows.filter({ hasText: 'MIMO POSTUPU' });
      await expect(marked).toHaveCount(1);
      await expect(marked).toContainText(club);
      await expect(marked.getByText('POSTUPUJE', { exact: true })).toHaveCount(0);
      expect(await viewer.locator('body').innerText()).not.toMatch(/klub/i);
      const overflow = await viewer.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    } finally {
      await viewer.close();
    }
  });
});
