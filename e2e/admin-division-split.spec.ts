import { expect as baseExpect, test, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

// DIV-002 AC1-4: the suggested split card and its review at phone and TV size. Synthetic data only: the Slovak sample
// names and division names are made up for this test, and the server is answered from `state` the way it answers.
interface Division { id: string; name: string; minAge: number; maxAge: number; sexRule: 'any' | 'male' | 'female'; stage: string }
interface Player { id: string; name: string; age: number | null; sex: string | null; status: string; divisionId: string | null; divisionManual: boolean }
interface State {
  divisions: Division[];
  players: Player[];
  /** The next accept is refused with this status and code (nothing stored). */
  refuse?: { status: number; code: string; field?: string };
  /** Every accept body that reached the fake, in order. */
  accepts: Array<{ assignments: Array<{ playerId: string; divisionId: string; manual: boolean }> }>;
}

const DETI = 'd-deti';
const MUZI = 'd-muzi';
const ZENY = 'd-zeny';

function freshState(): State {
  return {
    divisions: [
      { id: DETI, name: 'Deti', minAge: 0, maxAge: 17, sexRule: 'any', stage: 'pool' },
      { id: MUZI, name: 'Muži 18–35', minAge: 18, maxAge: 35, sexRule: 'male', stage: 'pool' },
      { id: ZENY, name: 'Ženy', minAge: 18, maxAge: 120, sexRule: 'female', stage: 'pool' },
    ],
    players: [
      { id: '00000000-0000-4000-8000-000000000001', name: 'Jozef Horváth', age: 25, sex: 'M', status: 'active', divisionId: null, divisionManual: false },
      { id: '00000000-0000-4000-8000-000000000002', name: 'Dušan Hudák', age: 30, sex: 'M', status: 'active', divisionId: null, divisionManual: false },
      { id: '00000000-0000-4000-8000-000000000003', name: 'Mária Kováčová', age: 40, sex: 'F', status: 'active', divisionId: null, divisionManual: false },
      { id: '00000000-0000-4000-8000-000000000004', name: 'Zuzana Lukáčová', age: null, sex: 'F', status: 'active', divisionId: null, divisionManual: false },
    ],
    accepts: [],
  };
}

/** What the server's suggestion says for the state: the rules of the open divisions, the players without a division. */
function suggestionOf(state: State) {
  const open = state.divisions.filter((d) => d.stage === 'pool');
  const assignments: Array<{ playerId: string; divisionId: string }> = [];
  const unplaced: string[] = [];
  for (const p of state.players.filter((x) => x.status === 'active' && x.divisionId === null && !x.divisionManual)) {
    const division = p.age === null || p.sex === null ? undefined : open.find((d) => (d.sexRule === 'any' || d.sexRule === (p.sex === 'M' ? 'male' : 'female')) && p.age! >= d.minAge && p.age! <= d.maxAge);
    if (division) assignments.push({ playerId: p.id, divisionId: division.id });
    else unplaced.push(p.id);
  }
  return { assignments, counts: open.map((d) => ({ divisionId: d.id, count: assignments.filter((a) => a.divisionId === d.id).length })), unplaced, flagged: [] };
}

async function fakeAdmin(page: Page, state: State) {
  await page.route('**/api/auth/get-session', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ session: { id: 's' }, user: { id: 'u', name: 'Správca Test' } }) }),
  );
  await page.route('**/api/public/tournament', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] }) }),
  );
  await page.route('**/api/admin/t/*/players**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ players: state.players.map((p) => ({ ...p, phone: null, email: null, personalTokenHash: 'test-token-not-real' })) }) }),
  );
  await page.route('**/api/admin/t/*/divisions**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^\/api\/admin\/t\/[^/]+\//, '/api/admin/');
    const json = (status: number, payload: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });

    if (req.method() === 'GET' && path === '/api/admin/divisions') return json(200, state.divisions.map((d) => ({ ...d, bestOfOverrides: {} })));
    if (req.method() === 'GET' && path === '/api/admin/divisions/suggestion') return json(200, suggestionOf(state));

    if (req.method() === 'POST' && path === '/api/admin/divisions/suggestion/accept') {
      const body = req.postDataJSON() as State['accepts'][number];
      state.accepts.push(body);
      if (state.refuse) {
        const refusal = state.refuse;
        state.refuse = undefined;
        return json(refusal.status, { code: refusal.code, field: refusal.field });
      }
      const skippedManual: string[] = [];
      let assignedCount = 0;
      for (const item of body.assignments) {
        const p = state.players.find((x) => x.id === item.playerId);
        if (!p) return json(404, { code: 'NOT_FOUND' });
        if (p.divisionManual) {
          skippedManual.push(p.id);
          continue;
        }
        p.divisionId = item.divisionId;
        p.divisionManual = item.manual;
        assignedCount += 1;
      }
      return json(200, { assignedCount, manualCount: 0, skippedManual, assignments: [] });
    }
    return json(404, { code: 'NOT_FOUND' });
  });
}

test('DIV-002 AC1-2: the card counts the suggestion; the review changes one player and accepts; the message says what was assigned', async ({ page }) => {
  const state = freshState();
  await fakeAdmin(page, state);
  await page.goto('/admin/t/t1/divisions');

  const card = page.getByRole('region', { name: 'Návrh rozdelenia' });
  await expect(card.getByText('NÁVRH PRIPRAVENÝ')).toBeVisible();
  await expect(card.getByText('Návrh pokrýva 4 hráčov.')).toBeVisible();
  await expect(card.getByText('Zuzana Lukáčová: chýba vek')).toBeVisible();

  await card.getByRole('button', { name: 'Zobraziť návrh a potvrdiť' }).click();
  const dialog = page.getByRole('dialog');
  // The focus starts on the safe default: ignoring the suggestion changes nothing.
  await expect(dialog.getByRole('button', { name: 'Zavrieť bez zmeny' })).toBeFocused();
  await dialog.getByRole('combobox', { name: 'Kategória pre Dušan Hudák' }).selectOption({ value: DETI });
  await dialog.getByRole('button', { name: 'Potvrdiť zaradenie' }).click();

  const message = page.getByRole('status').filter({ hasText: 'Zaradení 3 hráči.' });
  await expect(message).toBeVisible();
  expect(state.accepts).toHaveLength(1);
  expect(state.accepts[0].assignments.map((a) => a.playerId).sort()).toEqual(state.players.filter((p) => p.age !== null).map((p) => p.id).sort());
  expect(state.accepts[0].assignments.find((a) => a.playerId === state.players[1].id)).toEqual({ playerId: state.players[1].id, divisionId: DETI, manual: true });
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('DIV-002 AC2: ignoring the review sends nothing and leaves the pool as it was', async ({ page }) => {
  const state = freshState();
  await fakeAdmin(page, state);
  await page.goto('/admin/t/t1/divisions');
  const card = page.getByRole('region', { name: 'Návrh rozdelenia' });
  await card.getByRole('button', { name: 'Zobraziť návrh a potvrdiť' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Zavrieť bez zmeny' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(state.accepts).toHaveLength(0);
  expect(state.players.every((p) => p.divisionId === null)).toBe(true);
});

test('DIV-002 AC2-3: a refused accept says why, with the next step, and the review is read again', async ({ page }) => {
  const state = freshState();
  await fakeAdmin(page, state);
  await page.goto('/admin/t/t1/divisions');
  const card = page.getByRole('region', { name: 'Návrh rozdelenia' });
  await card.getByRole('button', { name: 'Zobraziť návrh a potvrdiť' }).click();
  const dialog = page.getByRole('dialog');
  // A division starts while the review is open, and the server refuses the accept.
  state.divisions[1].stage = 'started';
  state.refuse = { status: 409, code: 'MATCH_LOCKED' };
  await dialog.getByRole('button', { name: 'Potvrdiť zaradenie' }).click();
  await expect(dialog.getByRole('alert').filter({ hasText: 'Kategória medzitým začala' })).toBeVisible();
  await expect(dialog.getByRole('alert').filter({ hasText: 'Návrh sa medzitým zmenil' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Potvrdiť zaradenie' })).toBeDisabled();
});

// Seventy made-up players: sixty men aged 25 (Muži 18–35) and ten men in five narrow age divisions of two each.
function bigState(): State {
  const divisions: Division[] = [{ id: MUZI, name: 'Muži 18–35', minAge: 18, maxAge: 35, sexRule: 'male', stage: 'pool' }];
  const players: Player[] = [];
  for (let n = 1; n <= 70; n++) {
    const id = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const age = n <= 60 ? 25 : 40 + ((n - 61) % 5);
    if (n > 60 && n % 2 === 1) divisions.push({ id: `d-vet-${age}-${n}`, name: `Veteráni ${age}`, minAge: age, maxAge: age, sexRule: 'any', stage: 'pool' });
    players.push({ id, name: `Hráč Číslo ${String(n).padStart(2, '0')}`, age, sex: 'M', status: 'active', divisionId: null, divisionManual: false });
  }
  return { divisions, players, accepts: [] };
}

test('DIV-002 AC2 & AC4: at phone size a review of 70 players with five flagged divisions scrolls as one; every row and the accept button are reachable at 44 px', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'phone-webkit', 'the phone layout is checked at phone size');
  const state = bigState();
  await fakeAdmin(page, state);
  await page.goto('/admin/t/t1/divisions');
  const card = page.getByRole('region', { name: 'Návrh rozdelenia' });
  await expect(card.getByText('Návrh pokrýva 70 hráčov.')).toBeVisible();
  // Five divisions are under three players after accepting: each is flagged with the advice to merge it.
  await expect(card.getByText(/má po potvrdení málo hráčov/)).toHaveCount(5);

  await card.getByRole('button', { name: 'Zobraziť návrh a potvrdiť' }).click();
  const dialog = page.getByRole('dialog');
  const rows = dialog.locator('.admin-split-rows');
  // The rows do not make a box of their own: the dialog scrolls as one.
  await expect(rows).toHaveCSS('max-height', 'none');
  await expect(rows.locator('li')).toHaveCount(70);

  const last = dialog.getByRole('combobox', { name: 'Kategória pre Hráč Číslo 70' });
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  const select = await last.boundingBox();
  expect(select?.height ?? 0).toBeGreaterThanOrEqual(44);

  const accept = dialog.getByRole('button', { name: 'Potvrdiť zaradenie' });
  await accept.scrollIntoViewIfNeeded();
  await expect(accept).toBeInViewport();
  const button = await accept.boundingBox();
  expect(button?.height ?? 0).toBeGreaterThanOrEqual(44);
  await accept.click();
  await expect(page.getByRole('status').filter({ hasText: 'Zaradených 70 hráčov.' })).toBeVisible();
  expect(state.accepts[0].assignments).toHaveLength(70);
});
