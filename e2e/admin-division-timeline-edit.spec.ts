import { expect as baseExpect, test, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

interface Division { id: string; name: string; minAge: number; maxAge: number; sexRule: 'any' | 'male' | 'female'; stage: string }
interface Player { id: string; divisionId: string | null; status: string; age: number | null; sex: 'M' | 'F' | null }
interface Sent { method: string; path: string; body: unknown }

// Synthetic data only: the server's default divisions and made-up player ids and ages.
function state(divisions?: Division[]) {
  const pid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const players: Player[] = [
    { id: pid(1), divisionId: 'deti', status: 'active', age: 6, sex: 'M' },
    { id: pid(2), divisionId: 'deti', status: 'active', age: 12, sex: 'F' },
    { id: pid(3), divisionId: 'deti', status: 'active', age: 15, sex: 'M' },
    { id: pid(4), divisionId: 'm18', status: 'active', age: 25, sex: 'M' },
    { id: pid(5), divisionId: 'm36', status: 'active', age: 50, sex: 'M' },
    { id: pid(6), divisionId: 'zeny', status: 'active', age: 30, sex: 'F' },
  ];
  return {
    divisions: divisions ?? [
      { id: 'deti', name: 'Deti', minAge: 0, maxAge: 17, sexRule: 'any', stage: 'pool' },
      { id: 'm18', name: 'Muži 18–35', minAge: 18, maxAge: 35, sexRule: 'male', stage: 'pool' },
      { id: 'm36', name: 'Muži 36–65', minAge: 36, maxAge: 65, sexRule: 'male', stage: 'pool' },
      { id: 'm66', name: 'Muži 65+', minAge: 66, maxAge: 120, sexRule: 'male', stage: 'started' },
      { id: 'zeny', name: 'Ženy', minAge: 18, maxAge: 120, sexRule: 'female', stage: 'pool' },
    ],
    players,
    sent: [] as Sent[],
  };
}
type State = ReturnType<typeof state>;

// The divisions routes answer from `data` like the server: PATCH, create, split and merge change it.
async function fakeAdmin(page: Page, data: State) {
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
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^\/api\/admin\/t\/[^/]+/, '');
    const body = req.postDataJSON() as Record<string, unknown> | null;
    const json = (status: number, payload: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
    if (req.method() === 'GET' && path === '/divisions') return json(200, data.divisions.map((d) => ({ ...d, bestOfOverrides: {} })));
    if (req.method() !== 'GET') data.sent.push({ method: req.method(), path, body });
    if (req.method() === 'PATCH') {
      const found = data.divisions.find((d) => d.id === path.split('/').pop());
      if (!found) return json(404, { code: 'NOT_FOUND' });
      if (found.stage !== 'pool') return json(409, { code: 'MATCH_LOCKED' });
      Object.assign(found, body);
      return json(200, found);
    }
    if (req.method() === 'POST' && path === '/divisions') {
      const created = { ...(body as Omit<Division, 'stage'>), stage: 'pool' };
      data.divisions.push(created);
      return json(201, created);
    }
    if (req.method() === 'POST' && path === '/divisions/split') {
      const b = body as { sourceDivisionId: string; newDivision: Division; playerIds: string[] };
      data.divisions.push({ ...b.newDivision, stage: 'pool' });
      data.players = data.players.map((p) => (b.playerIds.includes(p.id) ? { ...p, divisionId: b.newDivision.id } : p));
      return json(201, b.newDivision);
    }
    if (req.method() === 'POST' && path === '/divisions/merge') {
      const b = body as { sourceDivisionIds: string[]; targetDivisionId: string };
      data.players = data.players.map((p) => (p.divisionId && b.sourceDivisionIds.includes(p.divisionId) ? { ...p, divisionId: b.targetDivisionId } : p));
      data.divisions = data.divisions.filter((d) => !b.sourceDivisionIds.includes(d.id));
      return json(200, data.divisions.find((d) => d.id === b.targetDivisionId));
    }
    return json(404, { code: 'NOT_FOUND' });
  });
}

async function open(page: Page, data: State) {
  await fakeAdmin(page, data);
  await page.goto('/admin/t/t1/divisions');
  await expect(page.getByRole('region', { name: 'Časová os veku' })).toBeVisible();
}

const changes = (data: State) => data.sent.map(({ method, path, body }) => ({ method, path, body }));

test('DIV-001 AC4: dragging a shared edge moves the neighbour too and saves both with PATCH', async ({ page }) => {
  const data = state();
  await open(page, data);
  const track = page.getByTestId('age-timeline-track');
  await track.scrollIntoViewIfNeeded();
  const box = (await track.boundingBox())!;
  const edge = page.getByTestId('age-timeline-edge-m18-right');
  const handle = (await edge.boundingBox())!;
  // A quarter down the handle: its middle holds the seam's merge button (as in the design).
  const grabY = handle.y + handle.height / 4;
  await page.mouse.move(handle.x + handle.width / 2, grabY);
  await page.mouse.down();
  // The boundary between ages 40 and 41 on the 0–100 axis. Either handle of the seam may be on top: the readout shows
  // the dragged edge's age (40 for Muži 18–35's upper age, 41 for Muži 36–65's lower age).
  await page.mouse.move(box.x + (41 / 101) * box.width, grabY, { steps: 5 });
  await expect(page.getByTestId('age-timeline-readout')).toHaveText(/^Vek: 4[01]$/);
  await page.mouse.up();
  await expect(page.getByRole('status').filter({ hasText: 'Vekové hranice boli uložené.' })).toBeVisible();
  expect(changes(data)).toEqual(
    expect.arrayContaining([
      { method: 'PATCH', path: '/divisions/m36', body: { minAge: 41 } },
      { method: 'PATCH', path: '/divisions/m18', body: { maxAge: 40 } },
    ]),
  );
  expect(data.sent).toHaveLength(2);
  await expect(page.getByTestId('age-timeline-edge-m18-right')).toHaveAttribute('aria-valuenow', '40');
});

test('DIV-001 AC4: the arrow keys move a focused edge by one year, and the focus stays on it', async ({ page }) => {
  const data = state();
  await open(page, data);
  const edge = page.getByRole('slider', { name: 'Muži 18–35: do veku' });
  await edge.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(edge).toHaveAttribute('aria-valuenow', '34');
  await expect(edge).toBeFocused();
  await expect(edge).not.toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(edge).toHaveAttribute('aria-valuenow', '33');
  // DIV-001 item 8: the edge shows its new age before the save is sent, so wait for the requests themselves.
  await expect.poll(() => changes(data)).toEqual([
    { method: 'PATCH', path: '/divisions/m18', body: { maxAge: 34 } },
    { method: 'PATCH', path: '/divisions/m36', body: { minAge: 35 } },
    { method: 'PATCH', path: '/divisions/m18', body: { maxAge: 33 } },
    { method: 'PATCH', path: '/divisions/m36', body: { minAge: 34 } },
  ]);
});

test('DIV-001 AC4: a tap on an edge saves nothing, and an open range keeps its end at the axis end', async ({ page }) => {
  const data = state();
  await open(page, data);
  const edge = page.getByTestId('age-timeline-edge-zeny-right');
  const box = (await edge.boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.up();
  await page.getByRole('slider', { name: 'Ženy: do veku' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('slider', { name: 'Ženy: do veku' })).toHaveAttribute('aria-valuenow', '120');
  expect(data.sent).toEqual([]);
});

test('DIV-003 AC1: a started division cannot be edited on the timeline, and nor can an edge it shares', async ({ page }) => {
  const data = state();
  await open(page, data);
  await expect(page.getByTestId('age-timeline-edge-m66-left')).toHaveCount(0);
  await page.getByRole('slider', { name: 'Muži 36–65: do veku' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByText('Na tejto hranici je kategória, ktorá už začala. Hranicu nie je možné posunúť.')).toBeVisible();
  expect(data.sent).toEqual([]);
});

test('DIV-001 AC4: a click on a gap creates a division over the gap for its sex', async ({ page }) => {
  const data = state([
    { id: 'deti', name: 'Deti', minAge: 0, maxAge: 17, sexRule: 'any', stage: 'pool' },
    { id: 'm18', name: 'Muži 18–35', minAge: 18, maxAge: 35, sexRule: 'male', stage: 'pool' },
    { id: 'm40', name: 'Muži 40+', minAge: 40, maxAge: 120, sexRule: 'male', stage: 'pool' },
    { id: 'zeny', name: 'Ženy', minAge: 18, maxAge: 120, sexRule: 'female', stage: 'pool' },
  ]);
  await open(page, data);
  await page.getByRole('button', { name: 'Kliknite pre vytvorenie novej kategórie: Medzera (nepriradení): vek 36–39, Muži' }).click();
  await expect(page.getByText('Kategória „Muži 36–39“ bola vytvorená.')).toBeVisible();
  expect(data.sent).toHaveLength(1);
  expect(data.sent[0]).toMatchObject({ method: 'POST', path: '/divisions', body: { name: 'Muži 36–39', minAge: 36, maxAge: 39, sexRule: 'male' } });
  await expect(page.getByTestId('age-timeline-gap')).toHaveCount(0);
});

test('DIV-001 AC5: "Opraviť medzery" gives each gap to the division below it', async ({ page }) => {
  const data = state([
    { id: 'deti', name: 'Deti', minAge: 0, maxAge: 15, sexRule: 'any', stage: 'pool' },
    { id: 'm', name: 'Muži', minAge: 18, maxAge: 120, sexRule: 'male', stage: 'pool' },
    { id: 'z', name: 'Ženy', minAge: 18, maxAge: 120, sexRule: 'female', stage: 'pool' },
  ]);
  await open(page, data);
  await page.getByRole('button', { name: 'Opraviť medzery' }).click();
  await expect(page.getByText('Medzery na časovej osi boli dorovnané.')).toBeVisible();
  expect(changes(data)).toEqual([{ method: 'PATCH', path: '/divisions/deti', body: { maxAge: 17 } }]);
  await expect(page.getByRole('button', { name: 'Opraviť medzery' })).toHaveCount(0);
});

test('DIV-003 AC1: the age seam merges two neighbours after an in-app confirmation', async ({ page }) => {
  const data = state();
  await open(page, data);
  await page.getByTestId('age-timeline-block-m18').hover();
  await page.getByRole('button', { name: 'Zlúčiť so susednou vekovou kategóriou: Muži 18–35 + Muži 36–65' }).click();
  const dialog = page.getByRole('dialog', { name: 'Zlúčiť kategórie?' });
  await expect(dialog).toContainText('Všetci hráči kategórie „Muži 36–65“ prejdú do kategórie „Muži 18–35“');
  await expect(dialog).toContainText('Výsledok: „Muži 18–65“, vek 18–65, Muži.');
  await dialog.getByRole('button', { name: 'Zlúčiť' }).click();
  await expect(page.getByText('Zlúčené do kategórie „Muži 18–65“.')).toBeVisible();
  expect(changes(data)).toEqual([
    { method: 'POST', path: '/divisions/merge', body: { sourceDivisionIds: ['m36'], targetDivisionId: 'm18' } },
    { method: 'PATCH', path: '/divisions/m18', body: { minAge: 18, maxAge: 65, name: 'Muži 18–65' } },
  ]);
});

// A men's and a women's division over the same range: the M/Ž seam's only partner (other ranges would overlap).
function sameRange() {
  return state([
    { id: 'deti', name: 'Deti', minAge: 0, maxAge: 17, sexRule: 'any', stage: 'pool' },
    { id: 'm18', name: 'Muži 18+', minAge: 18, maxAge: 120, sexRule: 'male', stage: 'pool' },
    { id: 'z18', name: 'Ženy 18+', minAge: 18, maxAge: 120, sexRule: 'female', stage: 'pool' },
  ]);
}

test('DIV-003 AC1: the M/Ž seam merges a men\'s and a women\'s division of the same range after a confirmation', async ({ page }) => {
  const data = sameRange();
  await open(page, data);
  await page.getByTestId('age-timeline-block-m18').hover();
  await page.getByRole('region', { name: 'Časová os veku' }).getByRole('button', { name: 'Zlúčiť Muži a Ženy: Muži 18+ + Ženy 18+' }).click();
  const dialog = page.getByRole('dialog', { name: 'Zlúčiť kategórie?' });
  await expect(dialog).toContainText('Výsledok: „Spoločná 18+“, vek 18+, Bez rozdielu.');
  await dialog.getByRole('button', { name: 'Zlúčiť' }).click();
  await expect(page.getByText('Zlúčené do kategórie „Spoločná 18+“.')).toBeVisible();
  expect(changes(data)).toEqual([
    { method: 'POST', path: '/divisions/merge', body: { sourceDivisionIds: ['z18'], targetDivisionId: 'm18' } },
    { method: 'PATCH', path: '/divisions/m18', body: { minAge: 18, maxAge: 120, sexRule: 'any', name: 'Spoločná 18+' } },
  ]);
});

test('DIV-003 AC1: there is no M/Ž merge between different ranges, and cancelling a merge sends nothing', async ({ page }) => {
  const data = state();
  await open(page, data);
  await page.getByTestId('age-timeline-block-m18').hover();
  await expect(page.getByRole('region', { name: 'Časová os veku' }).getByRole('button', { name: /^Zlúčiť Muži a Ženy/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Zlúčiť so susednou vekovou kategóriou: Muži 18–35 + Muži 36–65' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Zrušiť' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(data.sent).toEqual([]);
});

test('DIV-003 AC1: "Rozdeliť vek" splits the range and moves the older players with the existing split', async ({ page }) => {
  const data = state();
  await open(page, data);
  await page.getByTestId('age-timeline-block-deti').hover();
  await page.getByRole('button', { name: 'Rozdeliť vek kategórie Deti na polovicu' }).click();
  await expect(page.getByText('Rozdelené na „Deti“ a „Deti 9–17“.')).toBeVisible();
  const [split, patch] = changes(data);
  expect(split).toMatchObject({
    method: 'POST',
    path: '/divisions/split',
    body: { sourceDivisionId: 'deti', newDivision: { name: 'Deti 9–17', minAge: 9, maxAge: 17, sexRule: 'any' }, playerIds: [data.players[1]!.id, data.players[2]!.id], byAge: true },
  });
  expect(patch).toEqual({ method: 'PATCH', path: '/divisions/deti', body: { maxAge: 8 } });
});

test('DIV-003 AC1: "Rozdeliť M/Ž" makes a men\'s and a women\'s division', async ({ page }) => {
  const data = state();
  await open(page, data);
  await page.getByTestId('age-timeline-block-deti').hover();
  await page.getByRole('button', { name: 'Rozdeliť kategóriu Deti na Muži a Ženy' }).click();
  await expect(page.getByText('Rozdelené na „Deti · Muži“ a „Deti · Ženy“.')).toBeVisible();
  const [split, patch] = changes(data);
  expect(split).toMatchObject({ path: '/divisions/split', body: { newDivision: { name: 'Deti · Ženy', sexRule: 'female' }, playerIds: [data.players[1]!.id] } });
  expect(patch).toEqual({ method: 'PATCH', path: '/divisions/deti', body: { sexRule: 'male', name: 'Deti · Muži' } });
});

test('DIV-001 AC4: in free mode a moved edge changes only its division; the overlap is hatched with a warning', async ({ page }) => {
  const data = state();
  await open(page, data);
  const timeline = page.getByRole('region', { name: 'Časová os veku' });
  await expect(timeline.getByRole('button', { name: 'Prepojené hranice' })).toHaveAttribute('aria-pressed', 'true');
  await timeline.getByRole('button', { name: 'Voľný rozsah' }).click();
  await expect(timeline.getByRole('button', { name: 'Voľný rozsah' })).toHaveAttribute('aria-pressed', 'true');

  const edge = page.getByRole('slider', { name: 'Muži 18–35: do veku' });
  await edge.focus();
  await page.keyboard.press('ArrowRight');
  await expect(edge).toHaveAttribute('aria-valuenow', '36');
  // DIV-001 item 8: the edge shows its new age while the save is on its way, so wait for the request itself.
  await expect.poll(() => changes(data)).toEqual([{ method: 'PATCH', path: '/divisions/m18', body: { maxAge: 36 } }]);

  // Muži 36–65 still starts at 36: age 36 of men is in two divisions.
  await expect(page.getByTestId('age-timeline-overlap')).toHaveCount(1);
  await expect(page.getByTestId('age-timeline-overlap-warning')).toContainText('Kategórie sa prekrývajú: vek 36 (Muži)');

  // Back to linked mode: the edge moves its neighbour again.
  await timeline.getByRole('button', { name: 'Prepojené hranice' }).click();
  await page.getByRole('slider', { name: 'Deti: do veku' }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('slider', { name: 'Deti: do veku' })).toHaveAttribute('aria-valuenow', '16');
  await expect.poll(() => data.sent.slice(1).map((sent) => sent.path).sort()).toEqual(['/divisions/deti', '/divisions/m18', '/divisions/zeny']);
});

test('DIV-001 AC4: in free mode the card\'s age input changes only its own division', async ({ page }) => {
  const data = state();
  await open(page, data);
  await page.getByRole('region', { name: 'Časová os veku' }).getByRole('button', { name: 'Voľný rozsah' }).click();
  const input = page.getByRole('spinbutton', { name: 'Deti: Do veku' });
  await input.fill('19');
  await input.press('Enter');
  await expect(page.getByText('Vekové hranice boli uložené.')).toBeVisible();
  expect(changes(data)).toEqual([{ method: 'PATCH', path: '/divisions/deti', body: { maxAge: 19 } }]);
  await expect(page.getByTestId('age-timeline-overlap')).toHaveCount(2);
});

// #1304: dragging the left edge of the men's half of a sex split past the women's lower age re-sorted the blocks
// mid-drag, the dragged block moved in the page and lost its pointer capture, and the release never ended the drag.
test('DIV-001 AC4: a drag that passes the other half of a sex split ends on release and saves once', async ({ page }) => {
  const data = state([
    { id: 'deti-m', name: 'Chlapci', minAge: 0, maxAge: 17, sexRule: 'male', stage: 'pool' },
    { id: 'deti-z', name: 'Dievčatá', minAge: 0, maxAge: 17, sexRule: 'female', stage: 'pool' },
    { id: 'm18', name: 'Muži 18+', minAge: 18, maxAge: 120, sexRule: 'male', stage: 'pool' },
    { id: 'zeny', name: 'Ženy', minAge: 18, maxAge: 120, sexRule: 'female', stage: 'pool' },
  ]);
  await open(page, data);
  const track = page.getByTestId('age-timeline-track');
  await track.scrollIntoViewIfNeeded();
  const box = (await track.boundingBox())!;
  const handle = (await page.getByTestId('age-timeline-edge-deti-m-left').boundingBox())!;
  const block = page.getByTestId('age-timeline-block-deti-m');
  const widthBefore = (await block.boundingBox())!.width;
  const grabY = handle.y + handle.height / 2;
  await page.mouse.move(handle.x + handle.width / 2, grabY);
  await page.mouse.down();
  // The boundary between ages 2 and 3 on the 0–100 axis: Chlapci would start at 3, after Dievčatá's lower age 0.
  // The pointer drifts down below the track, as a hand does: a captured drag goes on wherever the pointer is, and no
  // other edge handle is under it to pick the drag up by chance.
  const offY = box.y + box.height + 20;
  await page.mouse.move(box.x + (3 / 101) * box.width, offY, { steps: 5 });
  await expect(page.getByTestId('age-timeline-readout')).toHaveText('Vek: 3');
  // Before the release the block already follows the pointer: only its place in the page stays put.
  await expect(block.getByRole('button', { name: /^Chlapci, 3–17,/ })).toBeVisible();
  expect((await block.boundingBox())!.width).toBeLessThan(widthBefore - 5);
  expect(data.sent).toEqual([]);
  await page.mouse.up();
  // The drag has ended: no readout, the block is no longer active, and the one change is saved.
  await expect(page.getByTestId('age-timeline-readout')).toHaveCount(0);
  await expect(page.getByTestId('age-timeline-block-deti-m')).not.toHaveClass(/age-timeline-block-active/);
  await expect.poll(() => changes(data)).toEqual([{ method: 'PATCH', path: '/divisions/deti-m', body: { minAge: 3 } }]);
  await expect(page.getByTestId('age-timeline-edge-deti-m-left')).toHaveAttribute('aria-valuenow', '3');
  // Later moves no longer reach the edge: nothing else is sent.
  await page.mouse.move(box.x + (8 / 101) * box.width, offY, { steps: 3 });
  await expect(page.getByTestId('age-timeline-edge-deti-m-left')).toHaveAttribute('aria-valuenow', '3');
  expect(data.sent).toHaveLength(1);
});

// #1304's safety net: a handle that loses its capture before the release ends the drag, saving the last preview once.
test('DIV-001 AC4: a lost pointer capture ends the drag, saving a moved edge once and a tap not at all', async ({ page }) => {
  const data = state();
  await open(page, data);
  const track = page.getByTestId('age-timeline-track');
  await track.scrollIntoViewIfNeeded();
  const box = (await track.boundingBox())!;
  const edge = page.getByTestId('age-timeline-edge-zeny-left');
  const loseCapture = () => edge.evaluate((node) => node.dispatchEvent(new PointerEvent('lostpointercapture', { bubbles: true, pointerId: 1 })));

  // A tap: the capture is lost before any move, so nothing is saved.
  let handle = (await edge.boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 4);
  await page.mouse.down();
  await loseCapture();
  await page.mouse.up();
  await expect(page.getByTestId('age-timeline-readout')).toHaveCount(0);
  expect(data.sent).toEqual([]);

  // A moved edge: the capture is lost mid-drag, the drag ends and the last preview is saved; the release adds nothing.
  handle = (await edge.boundingBox())!;
  const grabY = handle.y + handle.height / 4;
  await page.mouse.move(handle.x + handle.width / 2, grabY);
  await page.mouse.down();
  await page.mouse.move(box.x + (21 / 101) * box.width, grabY, { steps: 5 });
  await expect(page.getByTestId('age-timeline-readout')).toHaveText('Vek: 21');
  await loseCapture();
  await expect(page.getByTestId('age-timeline-readout')).toHaveCount(0);
  await page.mouse.up();
  // Linked mode: the seam at 18 is shared with Deti and Muži 18–35, and each of the three is saved once.
  const seam = [
    { method: 'PATCH', path: '/divisions/deti', body: { maxAge: 20 } },
    { method: 'PATCH', path: '/divisions/m18', body: { minAge: 21 } },
    { method: 'PATCH', path: '/divisions/zeny', body: { minAge: 21 } },
  ];
  await expect.poll(() => changes(data).sort((a, b) => a.path.localeCompare(b.path))).toEqual(seam);
  await expect(edge).toHaveAttribute('aria-valuenow', '21');
  expect(data.sent).toHaveLength(3);
});

// #1339: narrow blocks with age seams on both lanes: Kadeti (13–16, any sex) has Deti's seam on its left edge, and
// Ženy 17–19 its own seam to Ženy 20+ on its right edge.
function narrowBlocks() {
  return state([
    { id: 'deti', name: 'Deti', minAge: 0, maxAge: 12, sexRule: 'any', stage: 'pool' },
    { id: 'kadeti', name: 'Kadeti', minAge: 13, maxAge: 16, sexRule: 'any', stage: 'pool' },
    { id: 'm17', name: 'Muži 17+', minAge: 17, maxAge: 120, sexRule: 'male', stage: 'pool' },
    { id: 'z17', name: 'Ženy 17–19', minAge: 17, maxAge: 19, sexRule: 'female', stage: 'pool' },
    { id: 'z20', name: 'Ženy 20+', minAge: 20, maxAge: 120, sexRule: 'female', stage: 'pool' },
  ]);
}

async function tapCentre(page: Page, testId: string) {
  const block = page.getByTestId(testId);
  await block.scrollIntoViewIfNeeded();
  const box = (await block.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
}

test('DIV-001 AC11: on a phone a tap in the middle of a narrow block opens it, not the age seam over it', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone-webkit', 'the phone (touch) layout of the seam');
  const data = narrowBlocks();
  await open(page, data);
  for (const id of ['kadeti', 'z17']) {
    await tapCentre(page, `age-timeline-block-${id}`);
    await expect(page.getByTestId(`age-timeline-block-${id}`)).toHaveAttribute('data-bar-open', 'true');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  expect(data.sent).toEqual([]);
});

test('DIV-003 AC1: on a phone the age seam sits outside the narrow block and still merges after a confirmation', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone-webkit', 'the phone (touch) layout of the seam');
  const data = narrowBlocks();
  await open(page, data);
  const seams = [
    { name: 'Zlúčiť so susednou vekovou kategóriou: Deti + Kadeti', block: 'kadeti', above: true },
    { name: 'Zlúčiť so susednou vekovou kategóriou: Ženy 17–19 + Ženy 20+', block: 'z17', above: false },
  ];
  for (const seam of seams) {
    const button = page.getByRole('button', { name: seam.name });
    await button.scrollIntoViewIfNeeded();
    const b = (await button.boundingBox())!;
    const block = (await page.getByTestId(`age-timeline-block-${seam.block}`).boundingBox())!;
    if (seam.above) expect(b.y + b.height).toBeLessThanOrEqual(block.y);
    else expect(b.y).toBeGreaterThanOrEqual(block.y + block.height);
    await button.tap();
    await expect(page.getByRole('dialog', { name: 'Zlúčiť kategórie?' })).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: 'Zrušiť' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }
  expect(data.sent).toEqual([]);
  await page.getByRole('button', { name: 'Zlúčiť so susednou vekovou kategóriou: Deti + Kadeti' }).tap();
  await page.getByRole('dialog', { name: 'Zlúčiť kategórie?' }).getByRole('button', { name: 'Zlúčiť' }).click();
  await expect.poll(() => changes(data)[0]).toEqual({ method: 'POST', path: '/divisions/merge', body: { sourceDivisionIds: ['kadeti'], targetDivisionId: 'deti' } });
});
