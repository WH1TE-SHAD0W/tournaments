import { expect as baseExpect, test, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

// Synthetic data only: a made-up tournament and made-up table labels. The phone and TV projects both run this file.
interface Table { id: string; tournamentId: string; label: string; status: 'free' | 'in_play' | 'out_of_service'; eventSeq: number }
interface State { tables: Table[]; nextId: number }

function freshState(labels: string[]): State {
  return { tables: labels.map((label, i) => ({ id: `t${i + 1}`, tournamentId: 'current', label, status: 'free', eventSeq: 0 })), nextId: labels.length + 1 };
}

// The session, the tournament details and the tables answer from `state`, the way the server does (TAB-001, ADM-002).
async function fakeAdmin(page: Page, state: State) {
  await page.route('**/api/auth/get-session', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ session: { id: 's' }, user: { id: 'u', name: 'Správca Test' } }) }),
  );
  await page.route('**/api/admin/t/*/divisions', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
  // ADM-002 item 2: the start and complete answers. These specs never press them, so a refusal is the answer if they are asked.
  await page.route('**/api/admin/t/*/tournament/*', (route) =>
    route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: 'INVALID_STATE', field: 'status' }) }),
  );
  await page.route('**/api/admin/t/*/tournament', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', status: 'Draft', refereePinSet: true, settings: {}, version: 'v1' }),
    }),
  );
  await page.route(/\/api\/admin\/t\/[^/]+\/tables\/?$/, async (route) => {
    const req = route.request();
    if (req.method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(state.tables) });
    // POST: the server refuses an eleventh table (tableCount) and otherwise makes the id.
    if (state.tables.length >= 10) return route.fulfill({ status: 400, contentType: 'application/json', body: '{"code":"VALIDATION_ERROR","field":"tableCount"}' });
    const body = req.postDataJSON() as { label: string };
    const created: Table = { id: `t${state.nextId++}`, tournamentId: 'current', label: body.label.trim(), status: 'free', eventSeq: 0 };
    state.tables.push(created);
    return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(created) });
  });
  await page.route(/\/api\/admin\/t\/[^/]+\/tables\/[^/]+$/, async (route) => {
    const req = route.request();
    const id = new URL(req.url()).pathname.split('/').pop()!;
    const found = state.tables.find((t) => t.id === id);
    if (!found) return route.fulfill({ status: 404, contentType: 'application/json', body: '{"code":"NOT_FOUND"}' });
    if (req.method() === 'PATCH') {
      found.label = (req.postDataJSON() as { label: string }).label;
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(found) });
    }
    if (state.tables.length <= 4) return route.fulfill({ status: 400, contentType: 'application/json', body: '{"code":"VALIDATION_ERROR","field":"tableCount"}' });
    state.tables = state.tables.filter((t) => t.id !== id);
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{"success":true}' });
  });
}

test('TAB-001 AC1: the admin sees how many tables are missing, adds one, and the new label is listed in natural order', async ({ page }) => {
  const state = freshState(['Stôl 10', 'Stôl 2', 'Stôl 1']);
  await fakeAdmin(page, state);
  await page.goto('/admin/t/t1/setup');
  await expect(page.getByRole('heading', { name: 'Stoly podujatia' })).toBeVisible();
  await expect(page.getByText('Podujatie nie je pripravené. Chýba ešte 1 stôl.')).toBeVisible();
  await page.getByLabel('NÁZOV NOVÉHO STOLA').fill('Stôl 3');
  await page.getByRole('button', { name: 'Pridať stôl' }).click();
  await expect(page.getByText('Pridaný stôl: Stôl 3.')).toBeVisible();
  const inputs = page.getByLabel('NÁZOV STOLA');
  await expect(inputs).toHaveCount(4);
  await expect(inputs.nth(0)).toHaveValue('Stôl 1');
  await expect(inputs.nth(1)).toHaveValue('Stôl 2');
  await expect(inputs.nth(2)).toHaveValue('Stôl 3');
  await expect(inputs.nth(3)).toHaveValue('Stôl 10');
  await expect(page.getByText('Podujatie nie je pripravené.')).toHaveCount(0);
});

test('TAB-001 AC1: removing asks first and names the table; the confirmed removal takes it off the list', async ({ page }) => {
  const state = freshState(['Stôl 1', 'Stôl 2', 'Stôl 3', 'Stôl 4', 'Stôl 5']);
  await fakeAdmin(page, state);
  await page.goto('/admin/t/t1/setup');
  await page.getByRole('button', { name: 'Odstrániť stôl s názvom Stôl 5' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Odstrániť stôl s názvom Stôl 5?' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Odstrániť stôl' }).click();
  await expect(page.getByText('Odstránený stôl: Stôl 5.')).toBeVisible();
  await expect(page.getByLabel('NÁZOV STOLA')).toHaveCount(4);
  await expect(page.getByText('Podujatie musí mať aspoň 4 stoly, preto sa stôl nedá odstrániť.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Odstrániť stôl s názvom Stôl 4' })).toBeDisabled();
});

test('TAB-001 AC1: at 10 tables adding is disabled and the reason is shown as text', async ({ page }) => {
  const state = freshState(Array.from({ length: 10 }, (_, i) => `Stôl ${i + 1}`));
  await fakeAdmin(page, state);
  await page.goto('/admin/t/t1/setup');
  await expect(page.getByText('Podujatie má najviac 10 stolov. Ak chcete pridať ďalší, najprv odstráňte jeden.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pridať stôl' })).toBeDisabled();
});
