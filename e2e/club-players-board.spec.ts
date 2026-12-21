import { randomUUID } from 'node:crypto';
import { expect as baseExpect, test, type APIRequestContext, type Page } from '@playwright/test';
import { signInAdminPage, startSweepStack, type SweepStack } from './route-sweep';

// ADM-019 item 3 after the draw (#1342) at phone size (390x844, WebKit): the admin groups board warns about a group with
// more than a quarter club players, names it with its count, clears the warning on a swap that brings the group under
// the threshold, never blocks the lock, and shows nothing once the groups are locked; the public Groups tab never shows
// it. Nothing of our own server is faked (#733): the route sweep's stack runs the real server against a fresh, migrated
// Postgres database. This spec adds its own division of eight women, two of them marked as club players, and starts it
// (the draw makes two groups of four). Names are synthetic (docs/05-slovak.md).

const expect = baseExpect.configure({ timeout: 15000 });
const DIVISION = 'e2e-club-board';
const DIVISION_NAME = 'Ženy 30+';
const NAMES = ['Mária Kováčová', 'Lucia Sokolová', 'Zuzana Bieliková', 'Katarína Mlynárová', 'Eva Šimková', 'Jana Hudecová', 'Anna Balážová', 'Petra Tóthová'];
const CLUB = NAMES.slice(0, 2);
const TITLE = 'Hráči klubu sú viac ako štvrtina skupiny';

type Group = { id: string; name: string; members: Array<{ playerId: string; name: string; clubPlayer: boolean }> };

async function call(api: APIRequestContext, web: string, method: 'GET' | 'POST' | 'PUT', path: string, data?: unknown) {
  const res = await api.fetch(`${web}/api/admin${path}`, { method, headers: { 'x-request-id': randomUUID(), origin: web }, data });
  expect(res.status(), `${method} ${path}: ${await res.text()}`).toBeLessThan(300);
  return res.json();
}

const readGroups = async (api: APIRequestContext, web: string) => (await call(api, web, 'GET', `/divisions/${DIVISION}/groups`)) as Group[];

/** Puts both club players into the first group with the real swap route, so the board starts with one group over. */
async function clubTogether(api: APIRequestContext, web: string): Promise<{ over: Group; other: Group }> {
  let groups = await readGroups(api, web);
  const holder = groups.find((g) => g.members.some((m) => m.clubPlayer))!;
  const away = groups.find((g) => g.id !== holder.id && g.members.some((m) => m.clubPlayer));
  if (away) {
    const club = away.members.find((m) => m.clubPlayer)!;
    const plain = holder.members.find((m) => !m.clubPlayer)!;
    await call(api, web, 'POST', '/divisions/swap', { player1Id: club.playerId, player2Id: plain.playerId });
    groups = await readGroups(api, web);
  }
  const over = groups.find((g) => g.members.filter((m) => m.clubPlayer).length === 2)!;
  return { over, other: groups.find((g) => g.id !== over.id)! };
}

async function seed(page: Page, web: string) {
  const api = page.context().request;
  await call(api, web, 'POST', '/divisions', { id: DIVISION, name: DIVISION_NAME, minAge: 18, maxAge: 120, sexRule: 'female', groupSize: 4 });
  const ids: string[] = [];
  for (const [i, name] of NAMES.entries()) {
    const created = (await call(api, web, 'POST', '/players', { name, age: 30 + i, sex: 'F' })) as { id?: string; player?: { id?: string } };
    ids.push(String(created.player?.id ?? created.id));
  }
  for (const id of ids.slice(0, CLUB.length)) await call(api, web, 'PUT', `/players/${id}/club-player`, { clubPlayer: true });
  await call(api, web, 'POST', '/divisions/move-players', { playerIds: ids, targetDivisionId: DIVISION });
  await call(api, web, 'POST', `/divisions/${DIVISION}/start`, {});
}

test.describe('ADM-019 item 3: the club-player warning on the groups board after the draw, on the real server', () => {
  test.describe.configure({ mode: 'serial' });
  let stack: SweepStack;

  test.beforeAll(async () => {
    if (test.info().project.name !== 'phone-webkit') return;
    test.setTimeout(240_000);
    stack = await startSweepStack();
  });

  test.afterAll(async () => {
    await stack?.stop();
  });

  test('ADM-019 AC3: the board names the group over the threshold, a swap clears it, the lock is not blocked and removes it; nothing public', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-webkit', 'A phone flow (#1342).');
    test.setTimeout(120_000);
    const web = stack.fixture.web;
    await signInAdminPage(page, web);
    await seed(page, web);
    const api = page.context().request;
    const { over, other } = await clubTogether(api, web);
    const board = `${web}/admin/t/current/groups?divisions=${DIVISION}`;

    // After the draw: the group with 2 club players of 4 is named with its count; the other group is not.
    await page.goto(board);
    const warning = page.getByTestId('groups-club-warning');
    await expect(warning).toContainText(TITLE);
    await expect(warning.getByRole('listitem')).toHaveText([`${over.name}: 2 hráči klubu`]);
    await expect(warning).not.toContainText(other.name);
    // A warning only: the lock stays offered and enabled.
    await expect(page.getByRole('button', { name: 'Začať zápasy v skupinách' })).toBeEnabled();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);

    // A swap of one club player for a player of the other group: 1 of 4 in each, so the warning clears in the preview.
    const club = over.members.find((m) => m.clubPlayer)!;
    const plain = other.members.find((m) => !m.clubPlayer)!;
    const swap = page.getByRole('form', { name: 'Vymeniť dvoch hráčov' });
    await swap.getByLabel('Prvý hráč').selectOption(club.playerId);
    await swap.getByLabel('Druhý hráč').selectOption(plain.playerId);
    await swap.getByRole('button', { name: 'Vymeniť' }).click();
    await expect(page.getByTestId('groups-preview')).toBeVisible();
    await expect(warning).toHaveCount(0);
    await page.getByRole('button', { name: 'Uložiť zmeny' }).click();
    await expect(page.getByTestId('groups-preview')).toHaveCount(0);
    await expect(warning).toHaveCount(0);

    // Both club players together again: the warning is back, and the lock still goes through.
    const again = await clubTogether(api, web);
    await page.reload();
    await expect(warning.getByRole('listitem')).toHaveText([`${again.over.name}: 2 hráči klubu`]);
    await page.getByRole('button', { name: 'Začať zápasy v skupinách' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Začať zápasy' }).click();
    await expect(page.getByRole('button', { name: 'Začať zápasy v skupinách' })).toHaveCount(0);
    await expect(warning).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('region', { name: again.over.name })).toBeVisible();
    await expect(page.getByText(TITLE)).toHaveCount(0);

    // PRV-001 item 5: the public Groups tab shows the groups but never the warning or the word "klub".
    await page.goto(`${web}/t/current/groups`);
    await expect(page.getByText(CLUB[0]!).first()).toBeVisible({ timeout: 30_000 });
    expect(await page.locator('body').innerText()).not.toMatch(/klub|štvrtina skupiny/i);
  });
});
