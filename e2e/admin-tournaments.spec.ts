import { expect as baseExpect, test, type Page, type Route } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

// ADM-011 and ADM-012 in the console: the tournament list after sign-in, creating a tournament, choosing one (its id in
// the address, every admin request sent to /api/admin/t/<id>/…), and the archive and delete confirmations. The server is
// faked at its real paths (#1052, #1055); the server behaviour itself is covered by Vitest. Synthetic names only
// (docs/05-slovak.md).

type Row = { id: string; name: string; date: string; venue: string; status: string; ownerEmail?: string | null };
const A = '1b9c3d40-5e6f-4a71-8b92-a3c4d5e6f701';
const B = '2c0d4e51-6f70-4b82-9ca3-b4d5e6f70812';

const json = (route: Route, status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function fakeServer(page: Page, rows: Row[]) {
  const db = rows.map((r) => ({ ...r }));
  const seen: string[] = [];
  await page.route('**/api/auth/get-session', (route) =>
    json(route, 200, { session: { id: 's' }, user: { id: 'u', email: 'organizator@example.test', role: 'organiser', approvalStatus: 'approved' } }),
  );
  await page.route('**/api/admin/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    seen.push(`${method} ${path}`);
    if (path === '/api/admin/tournaments' && method === 'GET') return json(route, 200, { tournaments: db });
    if (path === '/api/admin/tournaments' && method === 'POST') {
      const body = request.postDataJSON() as { name: string; date: string; venue: string };
      const row = { id: B, ...body, status: 'Draft' };
      db.unshift(row);
      return json(route, 201, row);
    }
    const action = /^\/api\/admin\/tournaments\/([^/]+)(?:\/(archive))?$/.exec(path);
    if (action) {
      const row = db.find((r) => r.id === action[1]);
      if (!row) return json(route, 404, { code: 'NOT_FOUND' });
      if (method === 'DELETE') {
        db.splice(db.indexOf(row), 1);
        return json(route, 200, { ok: true });
      }
      row.status = 'Archived';
      return json(route, 200, row);
    }
    const scoped = /^\/api\/admin\/t\/([^/]+)\/(.*)$/.exec(path);
    if (scoped) {
      const row = db.find((r) => r.id === scoped[1]);
      if (!row) return json(route, 404, { code: 'NOT_FOUND' });
      if (scoped[2] === 'tournament') return json(route, 200, { ...row, refereePinSet: false, settings: {}, version: 'v1' });
      if (scoped[2] === 'divisions') return json(route, 200, []);
      if (scoped[2] === 'tables') return json(route, 200, []);
      return json(route, 200, {});
    }
    return json(route, 404, { code: 'NOT_FOUND' });
  });
  return { db, seen };
}

const ROWS: Row[] = [
  { id: A, name: 'Jesenný pohár Trnava', date: '2026-10-10', venue: 'Trnava', status: 'Completed' },
];

test('ADM-011 AC1 AC2 AC3: the console opens on the list; a new tournament opens its setup, and every request goes to it', async ({ page }) => {
  const server = await fakeServer(page, ROWS);
  await page.goto('/admin');
  await expect(page.getByRole('heading', { level: 1, name: 'Turnaje' })).toBeVisible();
  const list = page.getByRole('list', { name: 'Vaše turnaje' });
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list.getByRole('listitem').first()).toContainText('Ukončený');

  await page.getByRole('link', { name: 'Nový turnaj' }).click();
  await expect(page).toHaveURL(/\/admin\/new$/);
  await page.getByLabel('NÁZOV TURNAJA').fill('Vianočný turnaj Senec');
  await page.getByLabel('MIESTO KONANIA').fill('Senec');
  await page.getByLabel('DÁTUM ZAČIATKU').fill('2026-12-29');
  await page.getByRole('button', { name: 'Vytvoriť turnaj' }).click();

  await expect(page).toHaveURL(new RegExp(`/admin/t/${B}/setup$`));
  await expect(page.getByLabel('NÁZOV TURNAJA')).toHaveValue('Vianočný turnaj Senec');
  // The chosen tournament is named in the frame, and the setup read went to its own route (ADM-011 item 3).
  await expect(page.locator('.admin-sidebar-event, .tournaments-frame-bar').filter({ visible: true }).first()).toContainText('Vianočný turnaj Senec');
  expect(server.seen).toContain(`GET /api/admin/t/${B}/tournament`);
  expect(server.seen.some((s) => s === 'GET /api/admin/tournament')).toBe(false);

  // Another section stays on the same tournament; the link back returns to the list, which now has both.
  // In-app navigation, as an admin would: a full reload here raced the router's own
  // navigation to the new tournament's setup on WebKit.
  await page.getByRole('link', { name: 'Kategórie', exact: true }).filter({ visible: true }).first().click();
  await expect(page).toHaveURL(new RegExp(`/admin/t/${B}/divisions$`));
  await expect(page.getByRole('heading', { level: 1, name: 'Vekové kategórie' })).toBeVisible();
  await expect.poll(() => server.seen).toContain(`GET /api/admin/t/${B}/divisions`);
  await page.getByRole('link', { name: 'Všetky turnaje' }).filter({ visible: true }).first().click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(list.getByRole('listitem')).toHaveCount(2);
});

test('ADM-011 AC4: an unknown or another owner\'s tournament shows "not found" with a way back', async ({ page }) => {
  await fakeServer(page, ROWS);
  await page.goto('/admin/t/00000000-0000-4000-8000-000000000000/setup');
  await expect(page.getByRole('heading', { level: 1, name: 'Turnaj sa nenašiel' })).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: 'Všetky turnaje' }).last().click();
  await expect(page).toHaveURL(/\/admin$/);
});

test('ADM-012 AC1 AC3, ADM-011 AC6: archiving asks first, names the tournament, and the list then says it was done', async ({ page }) => {
  const server = await fakeServer(page, ROWS);
  await page.goto('/admin');
  await page.getByRole('link', { name: 'Archivovať turnaj Jesenný pohár Trnava' }).click();
  await expect(page).toHaveURL(new RegExp(`/admin/t/${A}/archive$`));
  await expect(page.getByRole('heading', { level: 1, name: 'Archivovať turnaj?' })).toBeVisible();
  await expect(page.getByText('10. októbra 2026 · Trnava · Ukončený')).toBeVisible();
  expect(server.seen.some((s) => s.startsWith('POST') && s.endsWith('/archive'))).toBe(false);
  await page.getByRole('button', { name: 'Áno, archivovať' }).click();
  await expect(page).toHaveURL(/\/admin\?done=archive$/);
  await expect(page.getByText('Turnaj je archivovaný.')).toBeVisible();
  // ADM-011 item 6: it stays in the list with its state; an organiser is offered no unarchive (ADM-012 item 6).
  const row = page.getByRole('list', { name: 'Vaše turnaje' }).getByRole('listitem').first();
  await expect(row).toContainText('Archivovaný');
  await expect(row.getByRole('link', { name: /archív/ })).toHaveCount(0);
});

test('ADM-012 AC3 AC6: deleting a draft asks first; cancel keeps it, confirm removes it', async ({ page }) => {
  await fakeServer(page, [{ id: A, name: 'Vianočný turnaj Senec', date: '2026-12-29', venue: 'Senec', status: 'Draft' }]);
  await page.goto('/admin');
  await page.getByRole('link', { name: 'Vymazať turnaj Vianočný turnaj Senec' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Vymazať turnaj?' })).toBeVisible();
  await page.getByRole('link', { name: 'Zrušiť' }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole('list', { name: 'Vaše turnaje' }).getByRole('listitem')).toHaveCount(1);
  await page.getByRole('link', { name: 'Vymazať turnaj Vianočný turnaj Senec' }).click();
  await page.getByRole('button', { name: 'Áno, vymazať turnaj' }).click();
  await expect(page.getByText('Turnaj je vymazaný.')).toBeVisible();
  await expect(page.getByText('Zatiaľ tu nie je žiadny turnaj')).toBeVisible();
});
