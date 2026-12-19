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
    // POST: the server refuses a table beyond the maximum of 12 (tableCount) and otherwise makes the id.
    if (state.tables.length >= 12) return route.fulfill({ status: 400, contentType: 'application/json', body: '{"code":"VALIDATION_ERROR","field":"tableCount"}' });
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
    if (state.tables.length <= 2) return route.fulfill({ status: 400, contentType: 'application/json', body: '{"code":"VALIDATION_ERROR","field":"tableCount"}' });
    state.tables = state.tables.filter((t) => t.id !== id);
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{"success":true}' });
  });
  // The control room board (TAB-006): no table has a match here. Registered last, so it wins over the route above.
  await page.route(/\/api\/admin\/t\/[^/]+\/tables\/board$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ tables: state.tables.map((t) => ({ id: t.id, label: t.label, status: t.status, seq: 0, current: null, queue: [], groups: [] })) }),
    }),
  );
}

const numbers = (n: number) => Array.from({ length: n }, (_, i) => String(i + 1));
const picker = (page: Page) => page.getByRole('list', { name: 'Čísla stolov' });

test('TAB-001 AC1: the number buttons fit the section width, are equal squares, and each number is centred', async ({ page }) => {
  await fakeAdmin(page, freshState(numbers(3)));
  await page.goto('/admin/t/t1/setup');
  await expect(page.getByRole('heading', { name: 'Stoly podujatia' })).toBeVisible();
  const buttons = picker(page).getByRole('button');
  await expect(buttons).toHaveCount(12);
  const layout = await picker(page).evaluate((list) => {
    const section = list.closest('section')!.getBoundingClientRect();
    return Array.from(list.querySelectorAll('button')).map((b) => {
      const box = b.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(b);
      const text = range.getBoundingClientRect();
      return {
        left: box.left - section.left,
        right: section.right - box.right,
        width: box.width,
        height: box.height,
        dx: Math.abs(text.left + text.width / 2 - (box.left + box.width / 2)),
        dy: Math.abs(text.top + text.height / 2 - (box.top + box.height / 2)),
      };
    });
  });
  for (const b of layout) {
    expect(b.left).toBeGreaterThanOrEqual(0);
    expect(b.right).toBeGreaterThanOrEqual(0);
    expect(b.width).toBeGreaterThanOrEqual(44);
    expect(b.width).toBeCloseTo(layout[0].width, 0);
    expect(b.height).toBeCloseTo(b.width, 0);
    expect(b.dx).toBeLessThanOrEqual(1.5);
    expect(b.dy).toBeLessThanOrEqual(2);
  }
  // No sideways scroll on the page at this width.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await picker(page).locator('xpath=ancestor::section[1]').screenshot({ path: test.info().outputPath('tables-picker.png') });
});

test('TAB-001 AC1: selecting a number adds that table in the orange style and the count goes up; deselecting removes it', async ({ page }) => {
  const state = freshState(numbers(2));
  await fakeAdmin(page, state);
  await page.goto('/admin/t/t1/setup');
  await expect(page.getByText('2 stoly', { exact: true })).toBeVisible();
  const five = page.getByRole('button', { name: 'Stôl 5' });
  await expect(five).toHaveAttribute('aria-pressed', 'false');
  await five.click();
  await expect(page.getByText('Pridaný stôl: 5.')).toBeVisible();
  await expect(five).toHaveAttribute('aria-pressed', 'true');
  await expect(five).toHaveClass(/admin-primary-button/);
  await expect(page.getByText('3 stoly', { exact: true })).toBeVisible();
  expect(state.tables.map((t) => t.label)).toEqual(['1', '2', '5']);
  await five.click();
  await expect(page.getByText('Odstránený stôl: 5.')).toBeVisible();
  await expect(five).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByText('2 stoly', { exact: true })).toBeVisible();
});

test('TAB-001 AC1: at the minimum of 2 a selected table stays selected and its reason shows on focus', async ({ page }) => {
  await fakeAdmin(page, freshState(numbers(2)));
  await page.goto('/admin/t/t1/setup');
  const one = page.getByRole('button', { name: 'Stôl 1', exact: true });
  await expect(one).toHaveAttribute('aria-disabled', 'true');
  await one.focus();
  const tip = page.getByRole('tooltip').filter({ hasText: 'Podujatie musí mať aspoň 2 stoly, preto sa stôl nedá odstrániť.' });
  await expect(tip).toBeVisible();
  const [tipBox, view] = [await tip.boundingBox(), page.viewportSize()];
  expect(tipBox && view && tipBox.x >= 0 && tipBox.x + tipBox.width <= view.width).toBe(true);
  await one.click({ force: true }); // an aria-disabled button: Playwright would wait for it to turn on
  await expect(one).toHaveAttribute('aria-pressed', 'true');
});

test('TAB-001 AC1: at 12 tables an extra-labelled table is listed after the numbers and unselected numbers are off', async ({ page }) => {
  await fakeAdmin(page, freshState([...numbers(11), 'Hala B']));
  await page.goto('/admin/t/t1/setup');
  await expect(page.getByText('12 stolov', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stôl 12' })).toHaveAttribute('aria-disabled', 'true');
  const hala = page.getByRole('list', { name: 'Ďalšie stoly' }).getByRole('button', { name: 'Odstrániť stôl Hala B' });
  await expect(hala).toBeVisible();
  await expect(hala).not.toHaveAttribute('aria-pressed');
});
