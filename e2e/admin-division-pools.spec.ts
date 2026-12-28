import { randomUUID } from 'node:crypto';
import { expect as baseExpect, test, type APIRequestContext, type Page } from '@playwright/test';
import { signInAdminPage, startSweepStack, type SweepStack } from './route-sweep';

// DIV-015 (#1670) at phone (390x844) and TV (1920x1080) size, WebKit: the toggle "Bežní / SSTZ" on Kategórie, its choice
// in the address, and a category created on the SSTZ timeline. Nothing of our own server is faked (#733): the route
// sweep's stack runs the real server against a fresh, migrated Postgres database. Names are synthetic (docs/05-slovak.md).

const expect = baseExpect.configure({ timeout: 15000 });
const DIVISIONS = '/admin/t/current/divisions';

async function send(api: APIRequestContext, web: string, method: 'post' | 'put', path: string, data: unknown) {
  const res = await api[method](`${web}${path}`, { headers: { 'x-request-id': randomUUID(), origin: web }, data });
  expect(res.status(), `${path}: ${await res.text()}`).toBeLessThan(300);
  return res.json();
}

/** One normal player and one SSTZ player, both 30, in no category. */
async function seed(page: Page, web: string) {
  const api = page.context().request;
  await send(api, web, 'post', '/api/admin/players', { name: 'Peter Novák', age: 30, sex: 'M' });
  await send(api, web, 'post', '/api/admin/players', { name: 'Ján Vlček', age: 30, sex: 'M' });
  const listed = await (await api.get(`${web}/api/admin/players`)).json();
  const { id } = listed.players.find((player: { name: string }) => player.name === 'Ján Vlček');
  await send(api, web, 'put', `/api/admin/players/${id}/state`, { state: 'sstz' });
}

const tile = (page: Page, label: string) => page.getByTestId('phase-stats').locator('.admin-stat-card').filter({ has: page.locator('header > span').getByText(label, { exact: true }) }).locator('strong');

test.describe('DIV-015: the categories of the normal and the SSTZ pool', () => {
  let stack: SweepStack;

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });

  test.afterAll(async () => {
    await stack?.stop();
  });

  test('DIV-015 AC2, AC3: the toggle switches the screen, the address keeps it, and an SSTZ category is made on its timeline', async ({ page }) => {
    const web = stack.fixture.web;
    await signInAdminPage(page, web);
    await seed(page, web);
    await page.goto(`${web}${DIVISIONS}`);

    // The seeded four play in "Muži 18–35"; Peter is the normal pool's fifth player, Ján the SSTZ pool's only one.
    const regular = page.getByTestId('pool-toggle-regular');
    const sstz = page.getByTestId('pool-toggle-sstz');
    await expect(regular).toHaveText('Bežní (5)');
    await expect(sstz).toHaveText('SSTZ (1)');
    await expect(regular).toHaveAttribute('aria-pressed', 'true');
    await expect(tile(page, 'Registrovaní')).toHaveText('5');
    await expect(page.getByRole('region', { name: 'Muži 18–35', exact: true })).toBeVisible();

    await sstz.click();
    await expect(page).toHaveURL(/\?pool=sstz$/);
    await expect(tile(page, 'Registrovaní')).toHaveText('1');
    await expect(page.locator('.admin-division-card')).toHaveCount(0);

    await page.getByTestId('age-timeline-gap').click();
    await expect(page.locator('.admin-division-card')).toHaveCount(1);
    await expect(tile(page, 'Priradení')).toHaveText('1');
    // Neither width scrolls sideways.
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

    await page.reload();
    await expect(sstz).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.admin-division-card')).toHaveCount(1);

    await regular.click();
    await expect(page).toHaveURL(/\/divisions$/);
    await expect(tile(page, 'Registrovaní')).toHaveText('5');
    await expect(page.locator('.admin-division-card')).toHaveCount(1);
    await expect(page.getByRole('region', { name: 'Muži 18–35', exact: true })).toBeVisible();
  });
});
