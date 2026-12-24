import { randomUUID } from 'node:crypto';
import { expect as baseExpect, test, type APIRequestContext, type Page } from '@playwright/test';
import { signInAdminPage, startSweepStack, type SweepStack } from './route-sweep';

// #1527 (DIV-014, ADM-003 item 8): the organiser finds a present player who is in no category and places them in a group
// by hand, before the group matches begin. At phone and TV size, WebKit, on the real server (#733). Synthetic names
// (docs/05-slovak.md).

const expect = baseExpect.configure({ timeout: 15000 });
const DETI = 'e2e-placement-deti';
const KIDS = ['Peter Novák', 'Ján Vlček', 'Lucia Sokolová', 'Zuzana Bieliková'] as const;
const LATE = 'Katarína Mlynárová';

async function send(api: APIRequestContext, web: string, method: 'post' | 'put', path: string, data: unknown) {
  const res = await api[method](`${web}${path}`, { headers: { 'x-request-id': randomUUID(), origin: web }, data });
  expect(res.status(), `${path}: ${await res.text()}`).toBeLessThan(300);
  return (await res.json()) as Record<string, unknown>;
}

const placement = (page: Page) => page.getByRole('combobox', { name: 'Filtrovať podľa zaradenia' });

test.describe('DIV-014: a late player is placed by hand', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: SweepStack;

  test.beforeAll(async () => {
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });

  test.afterAll(async () => {
    await stack?.stop();
  });

  test('DIV-014 AC2, AC3, ADM-003 AC8: found by the filter, moved into a group, and the group matches begin', async ({ page }) => {
    const web = stack.fixture.web;
    await signInAdminPage(page, web);
    const api = page.context().request;
    await send(api, web, 'post', '/api/admin/divisions', { id: DETI, name: 'Deti', minAge: 0, maxAge: 17, sexRule: 'any' });
    for (const name of KIDS) await send(api, web, 'post', '/api/admin/players', { name, age: 16, sex: 'M' });
    await send(api, web, 'post', `/api/admin/divisions/${DETI}/start`, {});
    await send(api, web, 'post', '/api/admin/players', { name: LATE, age: 16, sex: 'F' });

    await page.goto(`${web}/admin/t/current/players`);
    await expect(placement(page).getByRole('option', { name: 'Bez kategórie (1)' })).toBeAttached();
    await placement(page).selectOption('noDivision');
    await expect(page.locator('tbody tr')).toHaveCount(1);
    await page.getByRole('checkbox', { name: `Vybrať hráča ${LATE}` }).check();

    const bar = page.getByRole('region', { name: 'Hromadný presun hráčov' });
    await bar.getByRole('combobox', { name: 'Presunúť vybraných hráčov do' }).selectOption({ label: 'Deti' });
    await expect(bar).toContainText('Kategória už začala. Vyberte skupinu');
    await expect(bar.getByRole('button', { name: 'Presunúť vybraných' })).toBeDisabled();
    const group = bar.getByRole('combobox', { name: 'Cieľová skupina' });
    await group.selectOption({ index: 1 });
    for (const control of [placement(page), group]) expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await bar.getByRole('button', { name: 'Presunúť vybraných' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Presunutý 1 hráč do kategórie Deti.' })).toBeVisible();
    await expect(placement(page).getByRole('option', { name: 'Bez kategórie (0)' })).toBeAttached();

    const locked = await send(api, web, 'post', `/api/admin/divisions/${DETI}/lock`, {});
    // One group of five plays ten matches: the late player has theirs.
    expect(locked.matchesCount).toBe(10);
  });
});
