import { randomUUID } from 'node:crypto';
import { expect as baseExpect, test, type APIRequestContext, type Page } from '@playwright/test';
import { signInAdminPage, startSweepStack, type SweepStack } from './route-sweep';

// DIV-012 items 2 to 4 and DIV-001 item 11 (#1317) at phone (390x844) and TV (1920x1080) size, WebKit: the stats block,
// "Vytvoriť ďalšiu fázu" with its confirmation creating Fáza 2, the stacked phases, and the floating split bar of a narrow
// timeline block on hover, keyboard focus and tap. Nothing of our own server is faked (#733): the route sweep's stack runs
// the real server against a fresh, migrated Postgres database; its seeded division ("Muži 18–35", started, four players)
// is the one that stays in phase 1. Names are synthetic (docs/05-slovak.md).

const expect = baseExpect.configure({ timeout: 15000 });
const DIVISIONS = '/admin/t/current/divisions';

// Two pool divisions: Mladší 0–12 is wide; Kadeti 13–16 is 4 % of the 0–100 axis, so its name, count and split buttons
// live in the floating bar (DIV-001 item 11 Default: under 5.2 % and 8 %).
const CREATED = [
  { id: 'e2e-phase-mladsi', name: 'Mladší', minAge: 0, maxAge: 12, sexRule: 'any' },
  { id: 'e2e-phase-kadeti', name: 'Kadeti', minAge: 13, maxAge: 16, sexRule: 'any' },
] as const;

async function send(api: APIRequestContext, web: string, path: string, data: unknown) {
  const res = await api.post(`${web}${path}`, { headers: { 'x-request-id': randomUUID(), origin: web }, data });
  expect(res.status(), `${path}: ${await res.text()}`).toBeLessThan(300);
}

/** Two pool divisions and five active players in no division: three fit Mladší, one fits Kadeti, one adult fits none. */
async function seed(page: Page, web: string) {
  const api = page.context().request;
  for (const division of CREATED) await send(api, web, '/api/admin/divisions', division);
  const players = [
    ['Peter Novák', 8, 'M'],
    ['Lucia Sokolová', 10, 'F'],
    ['Ján Vlček', 11, 'M'],
    ['Zuzana Bieliková', 14, 'F'],
    ['Mária Kováčová', 40, 'F'],
  ] as const;
  for (const [name, age, sex] of players) await send(api, web, '/api/admin/players', { name, age, sex, ...(age < 16 ? { parentConsent: true } : {}) });
}

const tile = (page: Page, label: string) => page.getByTestId('phase-stats').locator('.admin-stat-card').filter({ has: page.locator('header > span').getByText(label, { exact: true }) }).locator('strong');

test.describe('DIV-012 and DIV-001 item 11: phases, the stats block and the narrow-block split bar', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: SweepStack;

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });

  test.afterAll(async () => {
    await stack?.stop();
  });

  test('DIV-012 AC2, DIV-001 AC11: the four counts, and the narrow block\'s bar on hover or tap and on keyboard focus', async ({ page }, testInfo) => {
    const web = stack.fixture.web;
    await signInAdminPage(page, web);
    await seed(page, web);
    await page.goto(`${web}${DIVISIONS}`);
    await expect(page.getByRole('heading', { level: 2, name: 'Fáza 1' })).toBeVisible();

    // DIV-012 AC2: nine active players: four fit a pool division (Priradení), the seeded four play (Hrajú), one adult fits none.
    await expect(tile(page, 'Registrovaní')).toHaveText('9');
    await expect(tile(page, 'Priradení')).toHaveText('4');
    await expect(tile(page, 'Hrajú')).toHaveText('4');
    await expect(tile(page, 'Nepriradení')).toHaveText('1');
    await expect(page.getByRole('button', { name: 'Vytvoriť ďalšiu fázu' })).toBeEnabled();

    // DIV-001 AC11: the narrow block shows no bar until it is hovered (desktop) or tapped (phone, no hover).
    const block = page.getByTestId('age-timeline-block-e2e-phase-kadeti');
    const bar = page.getByTestId('age-timeline-float-e2e-phase-kadeti');
    await block.scrollIntoViewIfNeeded();
    await expect(bar).toBeHidden();
    const main = block.locator('.age-timeline-block-main');
    // On a touch screen the block is covered by its 44 px edge handles: a tap on it (a handle that does not move) opens the bar.
    // The tap goes to the block's centre: the age-merge seam button sits outside the block on a touch screen (#1339).
    if (testInfo.project.name.startsWith('phone')) {
      const box = (await block.boundingBox())!;
      await block.tap({ position: { x: box.width / 2, y: box.height / 2 } });
    }
    else await block.hover();
    await expect(bar).toBeVisible();
    // Under 5.2 % the bar carries the name and the count as well as both splits.
    await expect(bar).toContainText('Kadeti');
    await expect(bar).toContainText('1');
    await expect(bar.getByRole('button', { name: 'Rozdeliť kategóriu Kadeti na Muži a Ženy' })).toBeVisible();
    await expect(bar.getByRole('button', { name: 'Rozdeliť vek kategórie Kadeti na polovicu' })).toBeVisible();
    // The bar sits outside the block, above it.
    const blockBox = (await block.boundingBox())!;
    const barBox = (await bar.boundingBox())!;
    expect(barBox.y + barBox.height).toBeLessThanOrEqual(blockBox.y + 1);

    // Keyboard: away from the block the bar hides; focusing the block shows it, and Tab reaches its first split.
    await page.getByRole('heading', { level: 2, name: 'Fáza 1' }).click();
    await page.mouse.move(0, 0);
    await expect(bar).toBeHidden();
    await main.focus();
    await expect(bar).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(bar.getByRole('button', { name: 'Rozdeliť kategóriu Kadeti na Muži a Ženy' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('status').filter({ hasText: 'Rozdelené na' })).toBeVisible();
    await expect(page.locator('.admin-division-card')).toHaveCount(4);
  });

  test('DIV-012 AC3, AC4: "Vytvoriť ďalšiu fázu" confirms the counts, creates Fáza 2 below Fáza 1, and each phase keeps its own divisions', async ({ page }) => {
    const web = stack.fixture.web;
    await signInAdminPage(page, web);
    await page.goto(`${web}${DIVISIONS}`);
    await expect(tile(page, 'Registrovaní')).toHaveText('9');

    await page.getByRole('button', { name: 'Vytvoriť ďalšiu fázu' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Vytvoriť fázu 2?');
    // Every active player not in the started division (five) and every pool division (Mladší and the two Kadeti halves).
    await expect(dialog).toContainText('Do novej fázy sa presunie 5 hráčov, ktorí nie sú v spustenej kategórii.');
    await expect(dialog).toContainText('Presunú sa 3 kategórie, ktoré ešte nezačali, aj s hráčmi.');
    await dialog.getByRole('button', { name: 'Vytvoriť fázu' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Fáza 2 je vytvorená.' })).toBeVisible();

    // DIV-012 AC4: stacked, Fáza 1 first; the started division stays in phase 1, the pool divisions moved to phase 2.
    await expect(page.getByRole('heading', { level: 2 })).toHaveText(['Fáza 1', 'Fáza 2']);
    const one = page.getByTestId('division-phase-1');
    const two = page.getByTestId('division-phase-2');
    await expect(one.getByRole('region', { name: 'Muži 18–35', exact: true })).toBeVisible();
    await expect(two.getByRole('region', { name: 'Mladší', exact: true })).toBeVisible();
    await expect(one.getByRole('region', { name: 'Mladší', exact: true })).toHaveCount(0);
    await expect(one.getByTestId('age-timeline-track')).toHaveCount(1);
    await expect(two.getByTestId('age-timeline-track')).toHaveCount(1);
    // Mladší counts its three phase-2 players; the totals are unchanged.
    await expect(two.getByRole('region', { name: 'Mladší', exact: true }).locator('.admin-division-player-count strong')).toHaveText('3');
    await expect(tile(page, 'Registrovaní')).toHaveText('9');
    await expect(tile(page, 'Hrajú')).toHaveText('4');
  });
});
