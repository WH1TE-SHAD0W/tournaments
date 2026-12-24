import { expect as baseExpect, test, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

// DIV-004 AC1-2: the stage of each division, its one next move and the confirmation that lists what it locks.
// Synthetic data only: the division names and player ids are made up for this test.
interface Division { id: string; name: string; minAge: number; maxAge: number; sexRule: 'any' | 'male' | 'female'; stage: string }

function freshState() {
  const divisions: Division[] = [
    { id: 'd-deti', name: 'Deti', minAge: 0, maxAge: 17, sexRule: 'any', stage: 'pool' },
    { id: 'd-zeny', name: 'Ženy', minAge: 18, maxAge: 120, sexRule: 'female', stage: 'group_stage' },
  ];
  const players = ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002'].map((id) => ({ id, divisionId: 'd-deti', status: 'active' }));
  return { divisions, players };
}

// Better Auth shapes (see admin-console.spec.ts); the divisions endpoints answer from `state` the way the server does.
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
    const json = (status: number, payload: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });

    if (req.method() === 'GET' && path === '/api/admin/divisions') return json(200, state.divisions.map((d) => ({ ...d, bestOfOverrides: {} })));
    // DIV-004 item 3: the real count of a start (the server's start set; here the division's active players).
    const sizes = /^\/api\/admin\/divisions\/([^/]+)\/group-sizes$/.exec(path);
    if (req.method() === 'GET' && sizes) {
      const playerCount = state.players.filter((p) => p.divisionId === sizes[1] && p.status === 'active').length;
      return json(200, { playerCount, groupCount: 1, sizes: [playerCount] });
    }

    const move = /^\/api\/admin\/divisions\/([^/]+)\/(start|lock)$/.exec(path);
    if (req.method() === 'POST' && move) {
      const found = state.divisions.find((d) => d.id === move[1]);
      if (!found) return json(404, { code: 'NOT_FOUND' });
      if (move[2] === 'start') {
        if (found.stage !== 'pool') return json(409, { code: 'MATCH_LOCKED' });
        found.stage = 'started';
        return json(200, { division: { ...found, bestOfOverrides: {} }, groups: [], memberships: [], lockedSummary: { groupsLocked: false, registrationClosed: false, startTimeRecorded: true } });
      }
      if (found.stage !== 'started') return json(409, { code: 'MATCH_LOCKED' });
      found.stage = 'group_stage';
      return json(200, { groups: [], matchesCount: 6 });
    }
    return json(404, { code: 'NOT_FOUND' });
  });
  // The lock confirmation reads the groups of its division (DIV-008 AC1). The exact route comes after the broad one above, so it wins.
  await page.route('**/api/admin/t/*/divisions/*/groups', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        {
          id: 'g-1',
          name: 'Skupina 1',
          locked: false,
          pinned: false,
          members: state.players.map((p, i) => ({ playerId: p.id, name: ['Peter Novák', 'Mária Kováčová'][i] ?? 'Jozef Horváth', position: i + 1, pinned: false, preAssigned: false })),
        },
      ]),
    }),
  );
}

test('DIV-004 AC1-2: a pool division shows its stage, lists what the start locks, and moves to started on confirm', async ({ page }) => {
  const state = freshState();
  await fakeAdmin(page, state);
  await page.goto('/admin/t/t1/divisions');
  const deti = page.getByRole('region', { name: 'Deti', exact: true });
  await expect(deti.getByText('Prihlasovanie')).toHaveAttribute('aria-current', 'step');

  await deti.getByRole('button', { name: 'Spustiť kategóriu' }).click();
  const dialog = page.getByRole('dialog');
  // DIV-004 item 3 (#1317): a start does not close registration, and the confirmation does not say so.
  await expect(dialog).not.toContainText('uzavrie');
  await expect(dialog).not.toContainText('Registrácia do tejto kategórie');
  await expect(dialog.getByText('Kategória prejde do ďalšej fázy a späť sa nevráti.', { exact: false })).toBeVisible();
  // The focus starts on the safe default; Cancel closes without a move.
  await expect(dialog.getByRole('button', { name: 'Zrušiť' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Zrušiť' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(state.divisions[0].stage).toBe('pool');

  await deti.getByRole('button', { name: 'Spustiť kategóriu' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Spustiť kategóriu' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Kategória Deti začala.' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Deti', exact: true }).getByText('Začatá')).toHaveAttribute('aria-current', 'step');
  expect(state.divisions[0].stage).toBe('started');
});

test('DIV-004 AC1: a group-stage division shows the bracket step disabled, with the line that the bracket comes first', async ({ page }) => {
  await fakeAdmin(page, freshState());
  await page.goto('/admin/t/t1/divisions');
  const zeny = page.getByRole('region', { name: 'Ženy', exact: true });
  await expect(zeny.getByRole('button', { name: 'Ďalší krok: play-off' })).toBeDisabled();
  await expect(zeny.getByText('Najprv treba rozpis play-off.', { exact: false })).toBeVisible();
});

test('DIV-004 AC1-2: the start and the dialog buttons are at least 44 px, the dialog is fixed on a direct load, and the screen has no sideways scroll', async ({ page }) => {
  await fakeAdmin(page, freshState());
  await page.goto('/admin/t/t1/divisions');
  const deti = page.getByRole('region', { name: 'Deti', exact: true });
  const box = await deti.getByRole('button', { name: 'Spustiť kategóriu' }).boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);

  await deti.getByRole('button', { name: 'Spustiť kategóriu' }).click();
  const dialog = page.getByRole('dialog');
  for (const name of ['Zrušiť', 'Spustiť kategóriu']) {
    const button = await dialog.getByRole('button', { name }).boundingBox();
    expect(button!.height).toBeGreaterThanOrEqual(44);
  }
  const close = await dialog.getByRole('button', { name: 'Zavrieť' }).boundingBox();
  expect(close!.width).toBeLessThanOrEqual(60);
  const backdrop = page.locator('.admin-dialog-backdrop');
  expect(await backdrop.evaluate((el) => getComputedStyle(el).position)).toBe('fixed');
});
