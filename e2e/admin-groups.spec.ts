import { expect as baseExpect, test, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

type Member = { playerId: string; name: string; position: number; pinned: boolean; preAssigned: boolean };
type Group = { id: string; name: string; locked: boolean; pinned: boolean; members: Member[] };

// Synthetic names from docs/05-slovak.md.
function initialGroups(): Group[] {
  return [
    {
      id: 'g-1',
      name: 'Skupina 1',
      locked: false,
      pinned: false,
      members: [
        { playerId: 'p-peter', name: 'Peter Novák', position: 1, pinned: false, preAssigned: false },
        { playerId: 'p-jozef', name: 'Jozef Horváth', position: 2, pinned: true, preAssigned: false },
      ],
    },
    {
      id: 'g-2',
      name: 'Skupina 2',
      locked: false,
      pinned: false,
      members: [{ playerId: 'p-maria', name: 'Mária Kováčová', position: 1, pinned: false, preAssigned: false }],
    },
    {
      id: 'g-3',
      name: 'Skupina 3',
      locked: true,
      pinned: false,
      members: [{ playerId: 'p-martin', name: 'Martin Tóth', position: 1, pinned: false, preAssigned: false }],
    },
  ];
}

interface FakeOptions {
  /** Answer the next swap with this status instead of applying it (409 shows the stale state). */
  swapStatus?: number;
}

// Better Auth shapes (dist/api/routes/session.mjs): get-session answers {session, user} or null.
// The divisions routes answer what divisions.routes.ts returns; the state of the groups changes with each move.
async function fakeServer(page: Page, opts: FakeOptions = {}) {
  const state = { groups: initialGroups(), moves: [] as unknown[], swaps: [] as unknown[] };
  await page.route('**/api/auth/get-session', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ session: { id: 's' }, user: { id: 'u', name: 'Správca Test' } }) }),
  );
  await page.route('**/api/public/tournament', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] }) }),
  );
  await page.route('**/api/admin/t/*/divisions', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 'div-a', name: 'Muži' }]) }),
  );
  // The placement panel reads these before it offers a choice (DIV-006 AC2); this spec places nobody.
  await page.route('**/api/admin/t/*/players**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ players: [] }) }),
  );
  await page.route('**/api/admin/t/*/divisions/div-a/group-sizes', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ playerCount: 3, groupSizes: [3], smallDivisionOptions: [] }) }),
  );
  await page.route('**/api/admin/t/*/divisions/div-a/groups', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(state.groups) }),
  );
  // The schedule panel reads the console's standings for its division (DIV-008 AC1); this board never opens it, so it is empty here.
  await page.route(/\/api\/admin\/(t\/[^/]+\/)?play\/standings/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ divisions: [] }) }),
  );
  await page.route('**/api/admin/t/*/divisions/move', async (route) => {
    const body = route.request().postDataJSON() as { playerId: string; targetGroupId: string };
    state.moves.push(body);
    const moving = state.groups.flatMap((g) => g.members).find((m) => m.playerId === body.playerId);
    state.groups = state.groups.map((g) => ({
      ...g,
      members: g.id === body.targetGroupId && moving ? [...g.members, { ...moving, position: g.members.length + 1 }] : g.members.filter((m) => m.playerId !== body.playerId),
    }));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true }) });
  });
  await page.route('**/api/admin/t/*/divisions/swap', async (route) => {
    if (opts.swapStatus) {
      return route.fulfill({ status: opts.swapStatus, contentType: 'application/json', body: JSON.stringify({ code: 'MATCH_LOCKED' }) });
    }
    const body = route.request().postDataJSON() as { player1Id: string; player2Id: string };
    state.swaps.push(body);
    const all = state.groups.flatMap((g) => g.members);
    const first = all.find((m) => m.playerId === body.player1Id);
    const second = all.find((m) => m.playerId === body.player2Id);
    if (first && second) {
      state.groups = state.groups.map((g) => ({
        ...g,
        members: g.members.map((m) => (m.playerId === first.playerId ? { ...second } : m.playerId === second.playerId ? { ...first } : m)),
      }));
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true }) });
  });
  return state;
}

test('DIV-007 AC1: the admin moves a player by tap, with 44 px targets and no drag', async ({ page }, testInfo) => {
  const state = await fakeServer(page);
  await page.goto('/admin/t/t1/groups');
  await expect(page.getByRole('heading', { level: 1, name: 'Náhľad skupín' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Skupina 1' })).toBeVisible();
  await expect(page.getByText('ZAMKNUTÁ', { exact: true })).toBeVisible();

  const moveForm = page.getByRole('form', { name: 'Presunúť hráča' });
  // Every control is at least 44 px high.
  for (const control of await moveForm.locator('select, button').all()) {
    expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await moveForm.getByLabel('Hráč na presun').selectOption('p-peter');
  await moveForm.getByLabel('Cieľová skupina').selectOption('g-2');
  await moveForm.getByRole('button', { name: 'Presunúť' }).click();

  // The change is staged (DIV-007 AC3): the preview lists it and nothing is sent until the save.
  const preview = page.getByRole('region', { name: 'Náhľad zmien' });
  await expect(preview).toContainText('Peter Novák: Skupina 1 → Skupina 2');
  expect(state.moves).toEqual([]);
  await preview.getByRole('button', { name: 'Uložiť zmeny' }).click();

  await expect(page.getByRole('status')).toContainText('Zmena je uložená.');
  await expect(page.getByRole('region', { name: 'Skupina 2' }).getByTestId('group-member')).toHaveCount(2);
  expect(state.moves).toEqual([{ playerId: 'p-peter', targetGroupId: 'g-2' }]);

  // No sideways scrolling on the phone or the TV.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, testInfo.project.name).toBeLessThanOrEqual(0);
});

test('DIV-007 AC1: the admin swaps two players by tap; a stale answer from the server shows the current state', async ({ page }) => {
  await fakeServer(page, { swapStatus: 409 });
  await page.goto('/admin/t/t1/groups');
  await expect(page.getByRole('region', { name: 'Skupina 2' })).toBeVisible();

  const swapForm = page.getByRole('form', { name: 'Vymeniť dvoch hráčov' });
  await swapForm.getByLabel('Prvý hráč').selectOption('p-peter');
  await swapForm.getByLabel('Druhý hráč').selectOption('p-maria');
  await swapForm.getByRole('button', { name: 'Vymeniť' }).click();
  // Staged first: the preview lists the swap; the save sends it and the server's stale answer shows the current state.
  const preview = page.getByRole('region', { name: 'Náhľad zmien' });
  await expect(preview).toContainText('Výmena: Peter Novák ↔ Mária Kováčová');
  await preview.getByRole('button', { name: 'Uložiť zmeny' }).click();

  const alert = page.getByRole('alert');
  await expect(alert).toContainText('Skupina bola medzitým zamknutá. Zmena sa neuložila.');
  await expect(alert).toContainText('Skupiny sa medzitým zmenili. Zobrazujeme aktuálny stav.');
});

test('DIV-007 AC1: a successful tap swap moves both players and reads the groups again', async ({ page }) => {
  const state = await fakeServer(page);
  await page.goto('/admin/t/t1/groups');
  await expect(page.getByRole('region', { name: 'Skupina 2' })).toBeVisible();
  const swapForm = page.getByRole('form', { name: 'Vymeniť dvoch hráčov' });
  await swapForm.getByLabel('Prvý hráč').selectOption('p-peter');
  await swapForm.getByLabel('Druhý hráč').selectOption('p-maria');
  await swapForm.getByRole('button', { name: 'Vymeniť' }).click();
  const preview = page.getByRole('region', { name: 'Náhľad zmien' });
  await expect(preview).toContainText('Výmena: Peter Novák ↔ Mária Kováčová');
  expect(state.swaps).toEqual([]);
  await preview.getByRole('button', { name: 'Uložiť zmeny' }).click();
  await expect(page.getByRole('status')).toContainText('Zmena je uložená.');
  await expect(page.getByRole('region', { name: 'Skupina 2' }).getByTestId('group-member').first()).toContainText('Peter Novák');
  await expect(page.getByRole('region', { name: 'Skupina 1' })).toContainText('Mária Kováčová');
  expect(state.swaps).toEqual([{ player1Id: 'p-peter', player2Id: 'p-maria' }]);
});

test('DIV-007 AC1: a player dragged onto another group moves there (desktop and TV only; phones use the tap controls)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'phone-webkit', 'Phones use the tap controls; the native drag is for the desktop and the TV.');
  const state = await fakeServer(page);
  await page.goto('/admin/t/t1/groups');
  const source = page.getByRole('region', { name: 'Skupina 1' }).getByTestId('group-member').first();
  const target = page.getByRole('region', { name: 'Skupina 2' });
  await expect(source).toHaveAttribute('draggable', 'true');
  // Playwright does not drive native HTML5 drag in WebKit, so the same drag events are dispatched with one DataTransfer.
  // The component's own handlers run (dragstart sets the player id, drop reads it); the Vitest tests cover the rest.
  await page.evaluate(() => {
    const dt = new DataTransfer();
    const from = document.querySelector('[data-player-id="p-peter"]') as HTMLElement;
    const to = document.querySelector('[data-group-id="g-2"]') as HTMLElement;
    from.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
    to.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
    to.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  });
  const preview = page.getByRole('region', { name: 'Náhľad zmien' });
  await expect(preview).toContainText('Peter Novák: Skupina 1 → Skupina 2');
  expect(state.moves).toEqual([]);
  await preview.getByRole('button', { name: 'Uložiť zmeny' }).click();
  await expect.poll(() => state.moves.length).toBe(1);
  expect(state.moves[0]).toEqual({ playerId: 'p-peter', targetGroupId: 'g-2' });
  await expect(target.getByTestId('group-member')).toHaveCount(2);
});

test('DIV-003 AC2: the admin moves a player who has not played out of one locked group into another, after a confirmation that names the group', async ({ page }) => {
  const state = await fakeServer(page);
  // A second locked group is the target; nothing is staged in this test.
  state.groups = state.groups.map((g) => (g.id === 'g-2' ? { ...g, locked: true } : g));
  const lockedMoves: unknown[] = [];
  await page.route('**/api/admin/t/*/divisions/move-players', async (route) => {
    lockedMoves.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ movedCount: 1 }) });
  });
  await page.goto('/admin/t/t1/groups');
  await expect(page.getByRole('region', { name: 'Skupina 2' })).toBeVisible();

  const panel = page.getByRole('region', { name: 'Presun hráča zo zamknutej skupiny' });
  await panel.getByLabel('Hráč zo zamknutej skupiny').selectOption('p-martin');
  await panel.getByLabel('Cieľ presunu').selectOption('g:g-2');
  await panel.getByRole('button', { name: 'Pokračovať k presunu' }).click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Martin Tóth sa presunie zo skupiny Skupina 3 do skupiny Skupina 2 v kategórii Muži.');
  await expect(dialog).toContainText('Jeho nezahrané zápasy v skupine Skupina 3 sa zmažú');
  await dialog.getByRole('button', { name: 'Presunúť hráča' }).click();

  await expect(page.getByRole('status')).toContainText('Hráč je presunutý.');
  expect(lockedMoves).toEqual([{ playerIds: ['p-martin'], targetDivisionId: 'div-a', targetGroupId: 'g-2' }]);
  await expect(page.getByRole('region', { name: 'Náhľad zmien' })).toHaveCount(0);
});
