import { expect as baseExpect, test, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

interface Division { id: string; name: string; minAge: number; maxAge: number; sexRule: 'any' | 'male' | 'female'; stage: string }
interface Player { id: string; divisionId: string | null; status: string; age: number; sex: 'M' | 'F'; manual: boolean }

// Synthetic data only: the server's default divisions and made-up player ids and ages.
function state() {
  const pid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const players: Player[] = [
    { id: pid(1), divisionId: 'deti', status: 'active', age: 12, sex: 'M', manual: false },
    { id: pid(2), divisionId: 'm18', status: 'active', age: 25, sex: 'M', manual: false },
    { id: pid(3), divisionId: 'm18', status: 'active', age: 30, sex: 'M', manual: false },
    { id: pid(4), divisionId: 'm18', status: 'active', age: 31, sex: 'M', manual: true },
    { id: pid(5), divisionId: 'm36', status: 'active', age: 50, sex: 'M', manual: false },
    { id: pid(6), divisionId: 'm66', status: 'active', age: 70, sex: 'M', manual: false },
    { id: pid(7), divisionId: 'zeny', status: 'active', age: 30, sex: 'F', manual: false },
    // In the started Muži 65+ although his age would fit Muži 28–65 after the drag: he is not moved.
    { id: pid(8), divisionId: 'm66', status: 'active', age: 30, sex: 'M', manual: false },
  ];
  const divisions: Division[] = [
    { id: 'deti', name: 'Deti', minAge: 0, maxAge: 17, sexRule: 'any', stage: 'pool' },
    { id: 'm18', name: 'Muži 18–35', minAge: 18, maxAge: 35, sexRule: 'male', stage: 'pool' },
    { id: 'm36', name: 'Muži 36–65', minAge: 36, maxAge: 65, sexRule: 'male', stage: 'pool' },
    { id: 'm66', name: 'Muži 65+', minAge: 66, maxAge: 120, sexRule: 'male', stage: 'started' },
    { id: 'zeny', name: 'Ženy', minAge: 18, maxAge: 120, sexRule: 'female', stage: 'pool' },
  ];
  return { divisions, players };
}
type State = ReturnType<typeof state>;

// The server's DIV-001 item 6 rule, as the fake answers it: after a saved range, players of pool divisions move to the
// narrowest pool division that fits them; manual moves, started divisions and players in a gap stay.
function reassign(data: State) {
  const pool = data.divisions.filter((d) => d.stage === 'pool');
  const fits = (d: Division, p: Player) => p.age >= d.minAge && p.age <= d.maxAge && (d.sexRule === 'any' || (d.sexRule === 'male') === (p.sex === 'M'));
  for (const p of data.players) {
    if (p.manual || !pool.some((d) => d.id === p.divisionId)) continue;
    const target = pool.filter((d) => fits(d, p)).sort((a, b) => a.maxAge - a.minAge - (b.maxAge - b.minAge))[0];
    if (target) p.divisionId = target.id;
  }
}

async function fakeAdmin(page: Page, data: State) {
  await page.route('**/api/auth/get-session', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ session: { id: 's' }, user: { id: 'u', name: 'Správca Test' } }) }),
  );
  await page.route('**/api/public/tournament', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] }) }),
  );
  await page.route('**/api/admin/t/*/players', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ players: data.players.map(({ manual: _manual, ...p }) => ({ ...p, name: 'Test', phone: null, email: null })) }),
    }),
  );
  await page.route('**/api/admin/t/*/divisions**', (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^\/api\/admin\/t\/[^/]+/, '');
    const json = (status: number, payload: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
    if (req.method() === 'GET' && path === '/divisions') return json(200, data.divisions.map((d) => ({ ...d, bestOfOverrides: {} })));
    if (req.method() === 'PATCH') {
      const found = data.divisions.find((d) => d.id === path.split('/').pop());
      if (!found) return json(404, { code: 'NOT_FOUND' });
      if (found.stage !== 'pool') return json(409, { code: 'MATCH_LOCKED' });
      Object.assign(found, req.postDataJSON());
      reassign(data);
      return json(200, found);
    }
    return json(404, { code: 'NOT_FOUND' });
  });
}

const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });

async function dragSeamTo(page: Page, boundary: number) {
  const track = page.getByTestId('age-timeline-track');
  await track.scrollIntoViewIfNeeded();
  const box = (await track.boundingBox())!;
  const handle = (await page.getByTestId('age-timeline-edge-m18-right').boundingBox())!;
  // A quarter down the handle: its middle holds the seam's merge button (as in the design).
  const grabY = handle.y + handle.height / 4;
  await page.mouse.move(handle.x + handle.width / 2, grabY);
  await page.mouse.down();
  await page.mouse.move(box.x + (boundary / 101) * box.width, grabY, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByRole('status').filter({ hasText: 'Vekové hranice boli uložené.' })).toBeVisible();
}

test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone-webkit', 'A phone flow (#1273).');
  const data = state();
  await fakeAdmin(page, data);
  await page.goto('/admin/t/t1/divisions');
  await expect(page.getByRole('region', { name: 'Časová os veku' })).toBeVisible();
  await expect(card(page, 'Muži 18–35').locator('.admin-division-player-count strong')).toHaveText('3');
  await expect(card(page, 'Muži 36–65').locator('.admin-division-player-count strong')).toHaveText('1');
  // The seam between 27 and 28: Muži 18–35 becomes 18–27 and Muži 36–65 becomes 28–65.
  await dragSeamTo(page, 28);
});

test('DIV-001 AC6: after the edge is released the card counts and shares follow the players who now fit', async ({ page }) => {
  // The 30-year-old moves to Muži 28–65; the 25-year-old stays; 8 active players in all.
  await expect(card(page, 'Muži 36–65').locator('.admin-division-player-count strong')).toHaveText('2');
  await expect(card(page, 'Muži 36–65')).toContainText('25 %');
});

test('DIV-001 AC6, DIV-002 AC3: a player moved by hand keeps their division', async ({ page }) => {
  // The 31-year-old moved by hand stays with the 25-year-old in Muži 18–35.
  await expect(card(page, 'Muži 18–35').locator('.admin-division-player-count strong')).toHaveText('2');
});

test('DIV-001 AC6, DIV-003: a started division and its players are not changed', async ({ page }) => {
  // Muži 28–65 now covers the started division's 30-year-old, but he and the 70-year-old stay in Muži 65+.
  await expect(card(page, 'Muži 36–65').locator('.admin-division-player-count strong')).toHaveText('2');
  await expect(card(page, 'Muži 65+').locator('.admin-division-player-count strong')).toHaveText('2');
});
