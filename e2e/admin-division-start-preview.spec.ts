import { expect as baseExpect, test, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

interface Member { playerId: string; name: string; position: number; pinned: boolean; preAssigned: boolean }

// Synthetic Slovak sample names (docs/05-slovak.md) and made-up ids; 8 active players in a pool division of target size 4.
const NAMES = ['Peter Novák', 'Mária Kováčová', 'Jozef Horváth', 'Anna Vargová', 'Martin Tóth', 'Eva Nagyová', 'Lukáš Baláž', 'Zuzana Molnárová'];
const pid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function state(groups: Array<{ id: string; name: string; pinned: boolean; members: Member[] }> = []) {
  return {
    division: { id: 'd-deti', name: 'Deti', minAge: 0, maxAge: 17, sexRule: 'any', stage: 'pool', groupSize: 4, groupCount: null, qualifiersCount: 2, qualifiersMode: 'per_group' },
    players: NAMES.map((name, i) => ({ id: pid(i + 1), name, age: 10 + i, sex: i % 2 === 0 ? 'M' : 'F', divisionId: 'd-deti', status: 'active' })),
    groups,
    starts: [] as unknown[],
  };
}
type State = ReturnType<typeof state>;

async function fakeAdmin(page: Page, data: State) {
  await page.route('**/api/auth/get-session', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ session: { id: 's' }, user: { id: 'u', name: 'Správca Test' } }) }),
  );
  await page.route('**/api/public/tournament', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] }) }),
  );
  await page.route('**/api/admin/t/*/players', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ players: data.players.map((p) => ({ arrivedAt: '2026-12-29T07:30:00.000Z', ...p, phone: null, email: null })) }) }),
  );
  await page.route('**/api/admin/t/*/divisions**', (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^\/api\/admin\/t\/[^/]+/, '');
    const json = (status: number, payload: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
    if (req.method() === 'GET' && path === '/divisions') return json(200, [{ ...data.division, bestOfOverrides: {} }]);
    // DIV-004 item 3: the real count of the start (the server's start set).
    if (req.method() === 'GET' && path === '/divisions/d-deti/group-sizes') return json(200, { playerCount: data.players.length, groupCount: 2, sizes: [4, 4] });
    if (req.method() === 'GET' && path === '/divisions/d-deti/groups') return json(200, data.groups.map((g) => ({ ...g, locked: false })));
    if (req.method() === 'POST' && path === '/divisions/d-deti/start') {
      data.starts.push(req.postDataJSON());
      data.division.stage = 'started';
      return json(200, { division: { ...data.division, bestOfOverrides: {} }, groups: [], memberships: [] });
    }
    return json(404, { code: 'NOT_FOUND' });
  });
}

async function openStart(page: Page, data: State) {
  await fakeAdmin(page, data);
  await page.goto('/admin/t/t1/divisions');
  await page.getByRole('region', { name: 'Deti', exact: true }).getByRole('button', { name: 'Spustiť kategóriu' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByTestId('start-preview')).toBeVisible();
  return dialog;
}

test('DIV-004 AC2: the start confirmation shows the groups, matches and qualifiers the start will make', async ({ page }) => {
  const dialog = await openStart(page, state());
  // 8 players at target size 4: two groups of 4 → 12 matches, top 2 of each → 4 qualifiers.
  const stats = dialog.locator('.start-preview-stats');
  await expect(stats.locator('div').nth(0)).toContainText('2');
  await expect(stats.locator('div').nth(0)).toContainText('Skupiny');
  await expect(stats.locator('div').nth(1)).toContainText('12');
  await expect(stats.locator('div').nth(2)).toContainText('4');
  // DIV-004 item 3 (#1317): the real count, and no word about closing registration.
  await expect(dialog).toContainText('Spustenie rozdelí 8 hráčov do skupín.');
  await expect(dialog).not.toContainText('uzavrie prihlasovanie');
  await expect(dialog.getByText('Zatiaľ nie sú vybraní žiadni nasadení hráči', { exact: false })).toBeVisible();
});

test('DIV-011 AC1: the admin picks two seeds in order, they land in different groups, and the start sends them', async ({ page }) => {
  const data = state();
  const dialog = await openStart(page, data);
  await dialog.getByRole('button', { name: 'Nasadiť hráča Mária Kováčová' }).click();
  await dialog.getByRole('button', { name: 'Nasadiť hráča Peter Novák' }).click();
  const seeded = dialog.getByRole('list', { name: 'Nasadení hráči (2)' });
  await expect(seeded.getByRole('listitem').nth(0)).toContainText('Mária Kováčová');
  await expect(seeded.getByRole('listitem').nth(0)).toContainText('Sk. A');
  await expect(seeded.getByRole('listitem').nth(1)).toContainText('Peter Novák');
  await expect(seeded.getByRole('listitem').nth(1)).toContainText('Sk. B');

  // Reorder: Peter becomes seed 1, in group A.
  await dialog.getByRole('button', { name: 'Posunúť Peter Novák vyššie' }).click();
  await expect(seeded.getByRole('listitem').nth(0)).toContainText('Peter Novák');
  await expect(seeded.getByRole('listitem').nth(0)).toContainText('Sk. A');

  await dialog.getByRole('button', { name: 'Spustiť kategóriu' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(data.starts).toEqual([{ seedPlayerIds: [pid(1), pid(2)] }]);
});

test('DIV-011 AC2: picking no seed starts the division as before, with an empty body', async ({ page }) => {
  const data = state();
  const dialog = await openStart(page, data);
  await dialog.getByRole('button', { name: 'Nasadiť hráča Anna Vargová' }).click();
  await dialog.getByRole('button', { name: 'Zrušiť nasadenia' }).click();
  await dialog.getByRole('button', { name: 'Spustiť kategóriu' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(data.starts).toEqual([{}]);
});

test('DIV-011 AC4: a pinned player is listed as fixed and cannot be seeded; DIV-011 AC8: seeds over drawn groups warn of the redraw', async ({ page }) => {
  const data = state([
    { id: 'g-a', name: 'Skupina A', pinned: false, members: [{ playerId: pid(3), name: NAMES[2]!, position: 1, pinned: true, preAssigned: false }, { playerId: pid(4), name: NAMES[3]!, position: 2, pinned: false, preAssigned: false }] },
    { id: 'g-b', name: 'Skupina B', pinned: false, members: [] },
  ]);
  const dialog = await openStart(page, data);
  const fixed = dialog.getByRole('list', { name: 'Pripnutí a ručne zaradení (1)' });
  await expect(fixed).toContainText('Jozef Horváth');
  await expect(fixed).toContainText('Sk. A');
  await expect(dialog.getByRole('button', { name: 'Nasadiť hráča Jozef Horváth' })).toHaveCount(0);

  await expect(dialog.getByText('Spustenie s nasadenými hráčmi ich rozlosuje znova', { exact: false })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Nasadiť hráča Anna Vargová' }).click();
  await expect(dialog.getByText('Spustenie s nasadenými hráčmi ich rozlosuje znova', { exact: false })).toBeVisible();
});

test('DIV-011 AC8: with no seed over drawn groups the start keeps every place, and says so instead of the redraw', async ({ page }) => {
  const data = state([
    { id: 'g-a', name: 'Skupina A', pinned: false, members: [{ playerId: pid(1), name: NAMES[0]!, position: 1, pinned: false, preAssigned: false }, { playerId: pid(2), name: NAMES[1]!, position: 2, pinned: false, preAssigned: false }] },
    { id: 'g-b', name: 'Skupina B', pinned: false, members: [{ playerId: pid(5), name: NAMES[4]!, position: 1, pinned: false, preAssigned: false }] },
  ]);
  const dialog = await openStart(page, data);
  await expect(dialog.getByText('Bez nasadenia zostane každý hráč vo svojej skupine', { exact: false })).toBeVisible();
  await expect(dialog.getByText('Skupiny už sú rozlosované. Spustenie s nasadenými', { exact: false })).toHaveCount(0);
  // Two existing groups stay: 8 players in 4 + 4.
  await expect(dialog.locator('.start-preview-stats div').nth(1)).toContainText('12');
  const pool = dialog.getByRole('list', { name: 'Hráči (8)' });
  await expect(pool.getByRole('listitem').filter({ hasText: 'Peter Novák' })).toContainText('Sk. A');
  await dialog.getByRole('button', { name: 'Nasadiť hráča Eva Nagyová' }).click();
  await expect(dialog.getByText('Skupiny už sú rozlosované. Spustenie s nasadenými', { exact: false })).toBeVisible();
});
