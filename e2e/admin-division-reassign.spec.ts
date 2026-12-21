import { randomUUID } from 'node:crypto';
import { expect as baseExpect, test, type APIRequestContext, type Page } from '@playwright/test';
import { signInAdminPage, startSweepStack, sweepSql, type SweepStack } from './route-sweep';

// DIV-001 item 6 (#1273) at phone size (390x844, WebKit): when the admin lets go of a dragged edge on the age timeline,
// the players whose age now fits the neighbour move there and the cards' counts and shares follow. Nothing of our own
// server is faked (#733): the route sweep's stack runs the real server against a fresh, migrated Postgres database. Its
// seeded division ("Muži 18–35", any sex 0–120, four players aged 25 to 28) is already locked, so it is the started
// division whose players fit the new ones but stay. Names are synthetic (docs/05-slovak.md). Since #1296 the cards count
// a pool division's players by its age range (DIV-001 item 7), so the stored placement is read from the players route.

const expect = baseExpect.configure({ timeout: 15000 });
const DIVISIONS = '/admin/t/current/divisions';
const YOUNG = 'e2e-reassign-young';
const OLD = 'e2e-reassign-old';

const count = (page: Page, name: string) => page.getByRole('region', { name, exact: true }).locator('.admin-division-player-count strong');

/** The stored division of each seeded player, by name (the admin players route). */
async function placement(page: Page, web: string): Promise<Record<string, string | null>> {
  const res = await page.context().request.get(`${web}/api/admin/players`, { headers: { origin: web } });
  expect(res.status()).toBe(200);
  const body = (await res.json()) as { players: Array<{ name: string; divisionId: string | null }> };
  return Object.fromEntries(body.players.map((p) => [p.name, p.divisionId]));
}

async function send(api: APIRequestContext, web: string, path: string, data: unknown) {
  const res = await api.post(`${web}${path}`, { headers: { 'x-request-id': randomUUID(), origin: web }, data });
  expect(res.status(), `${path}: ${await res.text()}`).toBeLessThan(300);
  return res.json() as Promise<Record<string, unknown>>;
}

/**
 * Two pool divisions for men, 18–35 and 36–65; four players stored in them by age (not by hand), one then moved by hand.
 * Since #1338 no route stores a player in a pool division automatically (the split suggestion, DIV-002, is retired and
 * a start takes its players into a started division), so that legacy placement is one SQL update on the stack's own
 * database; the hand move and everything after go through the real routes.
 */
async function seed(page: Page, web: string, stack: SweepStack) {
  const api = page.context().request;
  await send(api, web, '/api/admin/divisions', { id: YOUNG, name: 'Mladší muži', minAge: 18, maxAge: 35, sexRule: 'male' });
  await send(api, web, '/api/admin/divisions', { id: OLD, name: 'Starší muži', minAge: 36, maxAge: 65, sexRule: 'male' });
  const ids: Record<string, string> = {};
  for (const [name, age] of [['Marek Horváth', 25], ['Tomáš Kováč', 30], ['Jozef Baláž', 40], ['Ľubomír Hudák', 50]] as const) {
    const created = await send(api, web, '/api/admin/players', { name, age, sex: 'M' });
    ids[name] = String((created.player as { id?: string } | undefined)?.id ?? created.id);
  }
  await sweepSql(
    stack,
    "UPDATE players SET division_id = CASE WHEN age <= 35 THEN $1 ELSE $2 END, division_manual = false WHERE id = ANY($3::uuid[])",
    [YOUNG, OLD, Object.values(ids)],
  );
  // The 40-year-old is moved into the younger division by hand (a manual move is kept, DIV-001 item 6).
  await send(api, web, '/api/admin/divisions/move-players', { playerIds: [ids['Jozef Baláž']], targetDivisionId: YOUNG });
}

async function dragSeamTo(page: Page, boundary: number) {
  const track = page.getByTestId('age-timeline-track');
  await track.scrollIntoViewIfNeeded();
  const box = (await track.boundingBox())!;
  const handle = (await page.getByTestId(`age-timeline-edge-${YOUNG}-right`).boundingBox())!;
  // A quarter down the handle: its middle holds the seam's merge button (as in the design).
  const grabY = handle.y + handle.height / 4;
  await page.mouse.move(handle.x + handle.width / 2, grabY);
  await page.mouse.down();
  await page.mouse.move(box.x + (boundary / 101) * box.width, grabY, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByRole('status').filter({ hasText: 'Vekové hranice boli uložené.' })).toBeVisible();
}

test.describe('DIV-001 item 6: players follow a released timeline edge', () => {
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

  test('DIV-001 AC6, DIV-003: after the edge is released the counts and shares follow the ages; a hand-moved player and a started division stay', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-webkit', 'A phone flow (#1273).');
    const web = stack.fixture.web;
    await signInAdminPage(page, web);
    await seed(page, web, stack);
    await page.goto(`${web}${DIVISIONS}`);
    await expect(page.getByRole('region', { name: 'Časová os veku' })).toBeVisible();
    // DIV-001 AC7 (since #1317): the cards count what a start takes, so the 40-year-old moved by hand counts where he is
    // stored, in the younger division.
    await expect(count(page, 'Mladší muži')).toHaveText('3');
    await expect(count(page, 'Starší muži')).toHaveText('1');
    await expect(count(page, 'Muži 18–35')).toHaveText('4');

    // The seam between 27 and 28: the younger division becomes 18–27, the older 28–65.
    await dragSeamTo(page, 28);

    // DIV-001 AC6, AC7: the 30-year-old moves to the older division, which counts 30 and 50 (2 of 8 active: 25 %); the
    // younger keeps the 25-year-old and the 40-year-old moved by hand.
    await expect(count(page, 'Starší muži')).toHaveText('2');
    await expect(page.getByRole('region', { name: 'Starší muži', exact: true })).toContainText('25 %');
    await expect(count(page, 'Mladší muži')).toHaveText('2');
    // DIV-001 AC6: stored, the 30-year-old moved and the 40-year-old moved by hand stays with the 25-year-old.
    await expect.poll(async () => (await placement(page, web))['Tomáš Kováč']).toBe(OLD);
    const stored = await placement(page, web);
    expect(stored['Jozef Baláž']).toBe(YOUNG);
    expect(stored['Marek Horváth']).toBe(YOUNG);
    // DIV-003: the locked division keeps its four players, although the 28-year-old now fits the older division.
    await expect(count(page, 'Muži 18–35')).toHaveText('4');
  });
});
