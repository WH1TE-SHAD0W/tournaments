import { randomUUID } from 'node:crypto';
import { expect as baseExpect, test, type APIRequestContext, type Page } from '@playwright/test';
import { signInAdminPage, startSweepStack, SWEEP_PLAYER_NAMES, type SweepStack } from './route-sweep';

// Club players shown around the mark (ADM-019, #1326) at phone (390x844) and TV (1920x1080) size, WebKit, on the real
// server (#733: nothing of our own is faked). The route sweep's stack runs one division "Muži 18–35" of four players,
// started and locked; the first seeded player owns the fixture's personal token. Names are synthetic (docs/05-slovak.md).
const expect = baseExpect.configure({ timeout: 15000 });

async function admin(api: APIRequestContext, web: string, method: 'GET' | 'PUT', path: string, data?: unknown) {
  const res = await api.fetch(`${web}/api/admin${path}`, { method, headers: { 'x-request-id': randomUUID(), origin: web }, data });
  expect(res.status(), `${method} ${path}: ${await res.text()}`).toBeLessThan(300);
  return res.json();
}

const idOf = async (api: APIRequestContext, web: string, name: string): Promise<string> =>
  ((await admin(api, web, 'GET', '/players')) as { players: Array<{ id: string; name: string }> }).players.find((p) => p.name === name)!.id;

async function noSideScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe('ADM-019: club players shown around the mark, on the real server', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: SweepStack;

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });

  test.afterAll(async () => {
    await stack?.stop();
  });

  test('ADM-019 AC1: the players list badges, counts and filters the club players', async ({ page }) => {
    const web = stack.fixture.web;
    await signInAdminPage(page, web);
    const api = page.context().request;
    const club = SWEEP_PLAYER_NAMES[2]!;
    const other = SWEEP_PLAYER_NAMES[3]!;
    const id = await idOf(api, web, club);
    await admin(api, web, 'PUT', `/players/${id}/club-player`, { clubPlayer: true });
    try {
      await page.goto(`${web}/admin/t/current/players`);
      const clubRow = page.getByRole('row', { name: new RegExp(club) });
      await expect(clubRow.locator('.admin-club-badge')).toHaveText('Klub');
      await expect(page.getByRole('row', { name: new RegExp(other) }).locator('.admin-club-badge')).toHaveCount(0);
      await expect(page.getByText('Klub: 1', { exact: true })).toBeVisible();
      await page.getByLabel('Filtrovať podľa Off / Klub / SSTZ').selectOption({ label: 'Len Klub' });
      await expect(page.getByRole('row', { name: new RegExp(club) })).toBeVisible();
      await expect(page.getByRole('row', { name: new RegExp(other) })).toHaveCount(0);
      await noSideScroll(page);
    } finally {
      await admin(api, web, 'PUT', `/players/${id}/club-player`, { clubPlayer: false });
    }
  });

  test('ADM-019 AC5 / DSH-006 AC4: only the marked player\'s own card says "Hráš mimo postupu"', async ({ page }) => {
    const web = stack.fixture.web;
    await signInAdminPage(page, web);
    const api = page.context().request;
    const owner = SWEEP_PLAYER_NAMES[0]!;
    const id = await idOf(api, web, owner);
    const viewer: Page = await page.context().browser()!.newPage({ viewport: page.viewportSize()! });
    try {
      const card = `${web}/t/current/player?token=${encodeURIComponent(stack.fixture.playerToken)}`;
      await viewer.goto(card);
      await expect(viewer.getByText(owner).first()).toBeVisible({ timeout: 30_000 });
      await expect(viewer.getByText('Hráš mimo postupu')).toHaveCount(0);

      await admin(api, web, 'PUT', `/players/${id}/club-player`, { clubPlayer: true });
      await viewer.goto(card);
      await expect(viewer.getByText('Hráš mimo postupu').first()).toBeVisible({ timeout: 30_000 });
      expect(await viewer.locator('body').innerText()).not.toMatch(/klub/i);
      await noSideScroll(viewer);

      // The note is on the player's own card only: the public Groups tab shows the standings mark, never the note.
      await viewer.goto(`${web}/t/current/groups`);
      await expect(viewer.locator('.group-card').first().locator('.standings-row')).toHaveCount(4, { timeout: 30_000 });
      await expect(viewer.getByText('Hráš mimo postupu')).toHaveCount(0);
      const page2 = await (await api.get(`${web}/api/player?token=${encodeURIComponent(stack.fixture.playerToken)}`)).text();
      expect(page2).not.toMatch(/club/i);
    } finally {
      await viewer.close();
      await admin(api, web, 'PUT', `/players/${id}/club-player`, { clubPlayer: false });
    }
  });
});
