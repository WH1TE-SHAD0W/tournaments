import { randomUUID } from 'node:crypto';
import { expect as baseExpect, test, type APIRequestContext, type Page } from '@playwright/test';
import { signInAdminPage, startSweepStack, type SweepStack } from './route-sweep';

// #1478 (DIV-001 item 7, DIV-004 items 3 and 6, DIV-012 item 2, ADM-021 item 8): only present players count in a category
// and start in it, at phone (390x844) and TV (1920x1080) size, WebKit. Nothing of our own server is faked (#733): the
// route sweep's stack runs the real server on a fresh database. Names are synthetic (docs/05-slovak.md).

const expect = baseExpect.configure({ timeout: 15000 });
const DETI = 'e2e-present-deti';
const KIDS = ['Peter Novák', 'Ján Vlček', 'Lucia Sokolová', 'Zuzana Bieliková', 'Martin Tomčík'] as const;
const MISSING = ['Katarína Mlynárová', 'Jozef Baláž'] as const;

const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const count = (page: Page, name: string) => card(page, name).locator('.admin-division-player-count strong');
const tile = (page: Page, label: string) =>
  page.getByTestId('phase-stats').locator('.admin-stat-card').filter({ has: page.locator('header > span').getByText(label, { exact: true }) }).locator('strong');

async function send(api: APIRequestContext, web: string, method: 'post' | 'put', path: string, data: unknown) {
  const res = await api[method](`${web}${path}`, { headers: { 'x-request-id': randomUUID(), origin: web }, data });
  expect(res.status(), `${path}: ${await res.text()}`).toBeLessThan(300);
  return (await res.json()) as Record<string, unknown>;
}

test.describe('DIV-004 item 6: a category starts with the present players only', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: SweepStack;

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });

  test.afterAll(async () => {
    await stack?.stop();
  });

  test('DIV-001 AC7, DIV-004 AC3, AC6, DIV-012 AC2: the card, the five numbers and the start agree, and the missing are named', async ({ page }) => {
    const web = stack.fixture.web;
    await signInAdminPage(page, web);
    const api = page.context().request;
    await send(api, web, 'post', '/api/admin/divisions', { id: DETI, name: 'Deti', minAge: 0, maxAge: 17, sexRule: 'any' });
    for (const [i, name] of [...KIDS, ...MISSING].entries()) {
      const { player } = (await send(api, web, 'post', '/api/admin/players', { name, age: 8 + i, sex: 'M', ...(8 + i < 16 ? { parentConsent: true } : {}) })) as { player: { id: string } };
      if ((MISSING as readonly string[]).includes(name)) await send(api, web, 'put', `/api/admin/players/${player.id}/arrived`, { arrived: false });
    }

    await page.goto(`${web}/admin/t/current/divisions`);
    await expect(count(page, 'Deti')).toHaveText('5');
    await expect(tile(page, 'Registrovaní')).toHaveText('11');
    await expect(tile(page, 'Priradení')).toHaveText('5');
    // The seeded started category keeps its four players, though none of them is ticked.
    await expect(tile(page, 'Hrajú')).toHaveText('4');
    await expect(tile(page, 'Nepriradení')).toHaveText('0');
    await expect(tile(page, 'Neprítomní')).toHaveText('2');
    // Every tile stays on the screen, at both sizes.
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

    await card(page, 'Deti').getByRole('button', { name: 'Spustiť kategóriu' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Spustenie rozdelí 5 hráčov do skupín.');
    const leftOut = dialog.getByRole('list', { name: 'Neprítomní, ktorí sa vynechajú (2)' });
    for (const name of MISSING) await expect(leftOut).toContainText(name);
    await dialog.getByRole('button', { name: 'Spustiť kategóriu' }).click();
    await expect(dialog).toHaveCount(0);

    await expect(count(page, 'Deti')).toHaveText('5');
    await expect(tile(page, 'Hrajú')).toHaveText('9');
    await expect(tile(page, 'Priradení')).toHaveText('0');
    await expect(tile(page, 'Neprítomní')).toHaveText('2');
  });
});
