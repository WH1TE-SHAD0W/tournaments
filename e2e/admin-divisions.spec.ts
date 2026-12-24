import { expect as baseExpect, test, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

interface Division { id: string; name: string; minAge: number; maxAge: number; sexRule: 'any' | 'male' | 'female'; stage: string }
interface Player { id: string; divisionId: string | null; status: string }

// Synthetic data only: the divisions and player ids are made up for this test.
function freshState() {
  const divisions: Division[] = [
    { id: 'd-deti', name: 'Deti', minAge: 0, maxAge: 17, sexRule: 'any', stage: 'pool' },
    { id: 'd-zeny', name: 'Ženy', minAge: 18, maxAge: 120, sexRule: 'female', stage: 'group_stage' },
  ];
  const players: Player[] = [
    { id: '00000000-0000-4000-8000-000000000001', divisionId: 'd-deti', status: 'active' },
    { id: '00000000-0000-4000-8000-000000000002', divisionId: 'd-deti', status: 'active' },
    { id: '00000000-0000-4000-8000-000000000003', divisionId: 'd-deti', status: 'active' },
    { id: '00000000-0000-4000-8000-000000000004', divisionId: 'd-deti', status: 'active' },
    { id: '00000000-0000-4000-8000-000000000005', divisionId: 'd-zeny', status: 'active' },
  ];
  return { divisions, players };
}

// Better Auth shapes (see admin-console.spec.ts); the divisions endpoints answer from `state` like the server.
async function fakeAdmin(page: Page, state: ReturnType<typeof freshState>) {
  await page.route('**/api/auth/get-session', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ session: { id: 's' }, user: { id: 'u', name: 'Správca Test' } }) }),
  );
  await page.route('**/api/public/tournament', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] }) }),
  );
  await page.route('**/api/admin/t/*/players', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ players: state.players.map((p) => ({ arrivedAt: '2026-12-29T07:30:00.000Z', ...p, name: 'Test', age: null, sex: null, phone: null, email: null })) }) }),
  );
  await page.route('**/api/admin/t/*/divisions**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^\/api\/admin\/t\/[^/]+\//, '/api/admin/');
    const body = req.postDataJSON() as Record<string, unknown> | null;
    const json = (status: number, payload: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });

    if (req.method() === 'GET' && path === '/api/admin/divisions') return json(200, state.divisions.map((d) => ({ ...d, bestOfOverrides: {} })));

    // The server refuses a change to a division whose groups are locked (DIV-003 AC1).
    const lockedIds = state.divisions.filter((d) => d.stage !== 'pool').map((d) => d.id);

    if (req.method() === 'POST' && path === '/api/admin/divisions') {
      const created = { ...(body as Omit<Division, 'stage'>), stage: 'pool' };
      state.divisions.push(created);
      return json(201, created);
    }
    if (req.method() === 'PATCH') {
      const id = path.split('/').pop()!;
      if (lockedIds.includes(id)) return json(409, { code: 'MATCH_LOCKED' });
      const found = state.divisions.find((d) => d.id === id);
      if (found) found.name = (body as { name: string }).name;
      return json(200, found ?? {});
    }
    if (req.method() === 'POST' && path === '/api/admin/divisions/split') {
      const b = body as { sourceDivisionId: string; newDivision: Division; playerIds: string[] };
      if (lockedIds.includes(b.sourceDivisionId)) return json(409, { code: 'MATCH_LOCKED' });
      state.divisions.push({ ...b.newDivision, stage: 'pool' });
      state.players = state.players.map((p) => (b.playerIds.includes(p.id) ? { ...p, divisionId: b.newDivision.id } : p));
      return json(201, b.newDivision);
    }
    if (req.method() === 'POST' && path === '/api/admin/divisions/merge') {
      const b = body as { sourceDivisionIds: string[]; targetDivisionId: string };
      state.players = state.players.map((p) => (p.divisionId && b.sourceDivisionIds.includes(p.divisionId) ? { ...p, divisionId: b.targetDivisionId } : p));
      state.divisions = state.divisions.filter((d) => !b.sourceDivisionIds.includes(d.id));
      return json(200, state.divisions.find((d) => d.id === b.targetDivisionId));
    }
    return json(404, { code: 'NOT_FOUND' });
  });
}

test('DIV-003 AC1: the admin creates (on the timeline), renames, splits and merges a division, and the list follows', async ({ page }) => {
  const state = freshState();
  await fakeAdmin(page, state);
  await page.goto('/admin/t/t1/divisions');
  await expect(page.getByRole('heading', { level: 1, name: 'Vekové kategórie' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 3, name: 'Deti', exact: true })).toBeVisible();

  // DIV-003 AC1 (#1317): there is no create form; a division is created on the timeline, in a gap ("+ Nová kategória").
  await expect(page.getByPlaceholder('Vytvoriť vekovú kategóriu…')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Vytvoriť kategóriu' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Kliknite pre vytvorenie novej kategórie: Medzera (nepriradení): vek 18–100, Muži', exact: true }).click();
  await expect(page.getByRole('heading', { level: 3, name: 'Muži 18–100', exact: true })).toBeVisible();

  // Rename Deti; the field is focused and Save sends the new name.
  const deti = page.getByRole('region', { name: 'Deti', exact: true });
  await deti.getByRole('button', { name: 'Premenovať' }).click();
  await expect(deti.getByRole('textbox', { name: 'Nový názov kategórie Deti' })).toBeFocused();
  await deti.getByRole('textbox', { name: 'Nový názov kategórie Deti' }).fill('Mladší žiaci');
  await deti.getByRole('button', { name: 'Uložiť' }).click();
  await expect(page.getByRole('heading', { level: 3, name: 'Mladší žiaci', exact: true })).toBeVisible();

  // Split the renamed division: half its players go to the new one.
  const juniors = page.getByRole('region', { name: 'Mladší žiaci', exact: true });
  await juniors.getByRole('button', { name: 'Rozdeliť' }).click();
  await juniors.getByRole('textbox', { name: 'Názov novej kategórie' }).fill('Mladší žiaci 2');
  await juniors.getByRole('button', { name: 'Rozdeliť rovnomerne' }).click();
  await expect(page.getByRole('heading', { level: 3, name: 'Mladší žiaci 2', exact: true })).toBeVisible();

  // Merge Muži 18–100 into Mladší žiaci 2 (it has no players, so the source just goes).
  const seniori = page.getByRole('region', { name: 'Muži 18–100', exact: true });
  await seniori.getByRole('button', { name: 'Zlúčiť', exact: true }).click();
  await seniori.getByRole('combobox', { name: 'Zlúčiť do kategórie' }).selectOption({ label: 'Mladší žiaci 2' });
  await seniori.getByRole('button', { name: 'Zlúčiť hráčov' }).click();
  // The first step names the source, the target and the players; the confirm button arms after a short pause.
  await expect(seniori.getByText('Zlúčiť Muži 18–100 do Mladší žiaci 2: presunie sa 0 hráčov.')).toBeVisible();
  await seniori.getByRole('button', { name: 'Potvrdiť zlúčenie' }).click();
  await expect(page.getByRole('heading', { level: 3, name: 'Muži 18–100', exact: true })).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'Kategórie boli zlúčené.' })).toBeVisible();
});

test('DIV-003 AC1: a division whose groups are locked says so and offers no change', async ({ page }) => {
  await fakeAdmin(page, freshState());
  await page.goto('/admin/t/t1/divisions');
  const zeny = page.getByRole('region', { name: 'Ženy', exact: true });
  await expect(zeny.getByText('Skupiny sú zamknuté.')).toBeVisible();
  await expect(zeny.getByRole('button', { name: 'Premenovať' })).toHaveCount(0);
  await expect(zeny.getByRole('button', { name: 'Rozdeliť' })).toHaveCount(0);
});

test('DIV-003 AC1: the screen has no sideways scroll and its controls are at least 44 px', async ({ page }) => {
  await fakeAdmin(page, freshState());
  await page.goto('/admin/t/t1/divisions');
  await expect(page.getByRole('region', { name: 'Deti', exact: true })).toBeVisible();
  const deti = page.getByRole('region', { name: 'Deti', exact: true });
  for (const name of ['Premenovať', 'Rozdeliť', 'Zlúčiť']) {
    const box = await deti.getByRole('button', { name }).boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
