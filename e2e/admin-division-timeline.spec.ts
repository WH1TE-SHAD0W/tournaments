import { expect as baseExpect, test, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

interface Division { id: string; name: string; minAge: number; maxAge: number; sexRule: 'any' | 'male' | 'female'; stage: string }
interface Player { id: string; divisionId: string | null; status: string; age: number | null; sex: 'M' | 'F' | null }

// Synthetic data only: made-up ids and ages; the timeline shows counts, never names.
function state() {
  const divisions: Division[] = [
    { id: 'd-deti', name: 'Deti', minAge: 0, maxAge: 17, sexRule: 'any', stage: 'pool' },
    { id: 'd-muzi', name: 'Muži 18–35', minAge: 18, maxAge: 35, sexRule: 'male', stage: 'started' },
    { id: 'd-muzi-36', name: 'Muži 36–65', minAge: 40, maxAge: 120, sexRule: 'male', stage: 'pool' },
    { id: 'd-zeny', name: 'Ženy', minAge: 18, maxAge: 120, sexRule: 'female', stage: 'pool' },
  ];
  const player = (n: number, divisionId: string | null, age: number | null, sex: 'M' | 'F' | null, status = 'active'): Player => ({
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    divisionId,
    status,
    age,
    sex,
  });
  const players: Player[] = [
    player(1, 'd-deti', 12, 'M'),
    player(2, 'd-deti', 12, 'F'),
    player(3, 'd-deti', 15, 'M'),
    player(4, 'd-muzi', 25, 'M'),
    player(5, 'd-muzi', 30, 'M'),
    player(6, 'd-zeny', 30, 'F'),
    player(7, 'd-muzi-36', 50, 'M'),
    player(8, 'd-muzi-36', 50, 'M', 'withdrawn'),
    // An active pool player whose age is not known: counted in the shares, not in the histogram.
    player(9, null, null, 'F'),
  ];
  return { divisions, players };
}

async function fakeAdmin(page: Page, data: ReturnType<typeof state>) {
  await page.route('**/api/auth/get-session', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ session: { id: 's' }, user: { id: 'u', name: 'Správca Test' } }) }),
  );
  await page.route('**/api/public/tournament', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] }) }),
  );
  await page.route('**/api/admin/t/*/players', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ players: data.players.map((p) => ({ arrivedAt: '2026-12-29T07:30:00.000Z', ...p, name: 'Test', phone: null, email: null })) }) }),
  );
  await page.route('**/api/admin/t/*/divisions**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === 'GET' && /\/divisions$/.test(path)) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data.divisions.map((d) => ({ ...d, bestOfOverrides: {} }))) });
    }
    return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'NOT_FOUND' }) });
  });
}

test('DIV-001 AC4: the timeline shows every division as a block with its count and share, on the Muži / Ženy lanes', async ({ page }) => {
  await fakeAdmin(page, state());
  await page.goto('/admin/t/t1/divisions');
  const timeline = page.getByRole('region', { name: 'Časová os veku' });
  await expect(timeline).toBeVisible();

  // 8 active players: Deti has 3 of them (38 %); the share counts the player without an age too.
  await expect(timeline.getByRole('button', { name: 'Deti, 0–17, Bez rozdielu, 3 hráči, 38 % hráčov' })).toBeVisible();
  await expect(timeline.getByRole('button', { name: /^Ženy, 18–100\+, Ženy, 1 hráč, 13 % hráčov, málo hráčov na skupinovú fázu$/ })).toBeVisible();
  await expect(timeline.getByText('Muži', { exact: true }).first()).toBeAttached();

  // The men's lane sits above the women's lane.
  const men = await page.getByTestId('age-timeline-block-d-muzi').boundingBox();
  const women = await page.getByTestId('age-timeline-block-d-zeny').boundingBox();
  expect(men && women && men.y + men.height <= women.y).toBe(true);
});

test('DIV-003 AC1: a started division is drawn locked on the timeline', async ({ page }) => {
  await fakeAdmin(page, state());
  await page.goto('/admin/t/t1/divisions');
  const started = page.getByTestId('age-timeline-block-d-muzi');
  await expect(started).toHaveAttribute('data-locked', 'true');
  await expect(started.locator('.age-timeline-block-main')).toHaveAccessibleName(/kategória už začala, je zamknutá$/);
  await expect(page.getByTestId('age-timeline-block-d-deti')).not.toHaveAttribute('data-locked', 'true');
});

test('DIV-001 AC5: an age of a sex that no division covers is drawn as a hatched gap', async ({ page }) => {
  await fakeAdmin(page, state());
  await page.goto('/admin/t/t1/divisions');
  const gaps = page.getByTestId('age-timeline-gap');
  await expect(gaps).toHaveCount(1);
  await expect(gaps.first()).toContainText('Medzera (nepriradení): vek 36–39, Muži');
});

test('DIV-002 AC4: a division in the pool with fewer than 3 active players is flagged on its block', async ({ page }) => {
  await fakeAdmin(page, state());
  await page.goto('/admin/t/t1/divisions');
  await expect(page.getByTestId('age-timeline-block-d-zeny')).toHaveAttribute('data-small', 'true');
  await expect(page.getByTestId('age-timeline-block-d-deti')).not.toHaveAttribute('data-small', 'true');
  // A started division is not flagged (the warning is for the pool, where it can still be merged).
  await expect(page.getByTestId('age-timeline-block-d-muzi')).not.toHaveAttribute('data-small', 'true');
});

test('DIV-002 AC1: hovering an age shows its players by sex, the running total and the covering division, clear of the cursor', async ({ page }) => {
  await fakeAdmin(page, state());
  await page.goto('/admin/t/t1/divisions');
  const track = page.getByTestId('age-timeline-track');
  await track.scrollIntoViewIfNeeded();
  const box = (await track.boundingBox())!;
  // Age 12 on the 0–100 axis: the middle of its slot.
  const x = box.x + ((12 + 0.5) / 101) * box.width;
  await page.mouse.move(x, box.y + box.height * 0.8);

  const tooltip = page.getByTestId('age-timeline-tooltip');
  await expect(tooltip).toContainText('Vek 12');
  await expect(tooltip).toContainText('2 hráči');
  await expect(tooltip).toContainText('1 M · 1 Ž');
  await expect(tooltip).toContainText('2 / 7 (29 %)');
  await expect(tooltip).toContainText('Deti');
  const tip = (await tooltip.boundingBox())!;
  // The owner's note on #1104: the tooltip stays about 20 px clear of the cursor.
  expect(tip.x - x).toBeGreaterThanOrEqual(18);

  // Age 37 on the men's row is a gap; on the women's row it is covered by Ženy.
  await page.mouse.move(box.x + ((37 + 0.5) / 101) * box.width, box.y + 20);
  await expect(tooltip).toContainText('Vek 37');
  await expect(tooltip).toContainText('Medzera (nepriradení)');
  await page.mouse.move(box.x + ((37 + 0.5) / 101) * box.width, box.y + box.height - 20);
  await expect(tooltip).toContainText('Ženy');
});

test('DIV-002 AC1: the per-age figures are reachable with the keyboard', async ({ page }) => {
  await fakeAdmin(page, state());
  await page.goto('/admin/t/t1/divisions');
  const track = page.getByRole('group', { name: /^Vekové rozloženie hráčov/ });
  await track.focus();
  // The first key lands on age 0, then PageUp moves 10 years and each arrow 1 year.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('PageUp');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  const tooltip = page.getByTestId('age-timeline-tooltip');
  await expect(tooltip).toContainText('Vek 12');
  await expect(tooltip).toContainText('1 M · 1 Ž');
  await page.keyboard.press('Escape');
  await expect(tooltip).toHaveCount(0);
});

test('DIV-001 AC4: the max-age select changes only the visible axis', async ({ page }) => {
  await fakeAdmin(page, state());
  await page.goto('/admin/t/t1/divisions');
  const timeline = page.getByRole('region', { name: 'Časová os veku' });
  await timeline.getByLabel('Max. vek').selectOption('60');
  await expect(timeline.getByRole('button', { name: /^Ženy, 18–60\+/ })).toBeVisible();
  await timeline.getByLabel('Max. vek').selectOption('120');
  await expect(timeline.getByRole('button', { name: /^Ženy, 18–120,/ })).toBeVisible();
});

test('DIV-001 AC4: a block takes the admin to its division card, and the track scrolls sideways on a phone', async ({ page }) => {
  await fakeAdmin(page, state());
  await page.goto('/admin/t/t1/divisions');
  // The block's own button (its top left corner, clear of the split chips and edge handles) opens the card.
  await page.getByTestId('age-timeline-block-d-zeny').locator('.age-timeline-block-main').click({ position: { x: 40, y: 12 } });
  await expect(page.getByRole('region', { name: 'Ženy', exact: true })).toBeFocused();

  const scroll = page.locator('.age-timeline-scroll');
  const { scrollWidth, clientWidth } = await scroll.evaluate((el) => ({ scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }));
  const viewport = page.viewportSize()!;
  if (viewport.width < 720) expect(scrollWidth).toBeGreaterThan(clientWidth);
  else expect(scrollWidth).toBe(clientWidth);
  // Every block is at least 44 px high (the touch target).
  const block = (await page.getByTestId('age-timeline-block-d-deti').boundingBox())!;
  expect(block.height).toBeGreaterThanOrEqual(44);
});
