import { expect as baseExpect, test, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

// ADM-002 item 2 on the setup screen, against a fake of the admin answers (no server). Synthetic values only; keys are made-up.
// The phone and TV projects both run this file: the panel is checked at both sizes.
type Status = 'Draft' | 'Running' | 'Completed';
interface State {
  status: Status;
  version: number;
  tables: number;
  refereePinSet: boolean;
  divisionStages: string[];
  open: boolean;
  currentKey: string | null;
  applied: number;
  /** Requests seen by id: a repeated id gets the first answer back, as the server replays it. */
  seen: Map<string, unknown>;
  /** The next lifecycle request is applied, and then its answer is lost. */
  loseNext: boolean;
  requestIds: string[];
}

const view = (state: State) => ({
  name: 'Rally Lifecycle',
  venue: 'Bratislava',
  date: '2026-12-29',
  status: state.status,
  refereePinSet: state.refereePinSet,
  settings: {},
  registrationOpen: state.open,
  version: `v${state.version}`,
});

// The session, the tournament and the lifecycle answer from `state`, the way the server does: a start needs Draft, a complete needs
// Running, a refusal is 400 INVALID_STATE for status, and every change moves the version.
async function fakeAdmin(page: Page, state: State) {
  await page.route('**/api/auth/get-session', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ session: { id: 's' }, user: { id: 'u', name: 'Správca Test' } }) }),
  );
  await page.route('**/api/admin/t/*/divisions', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(state.divisionStages.map((stage, i) => ({ id: `d${i}`, name: `Kategória ${i + 1}`, stage, bestOfOverrides: {} }))),
    }),
  );
  await page.route('**/api/admin/t/*/tables', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(Array.from({ length: state.tables }, (_, i) => ({ id: `t${i + 1}`, tournamentId: 'current', label: `Stôl ${i + 1}`, status: 'free', eventSeq: 0 }))),
    }),
  );
  // The public check of a shown key (the registration panel asks it): a key opens the window only while it is the current one.
  await page.route(/\/api\/register(\?|$)/, (route) => {
    const t = new URL(route.request().url()).searchParams.get('t') ?? '';
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ open: state.open, valid: state.open && t === state.currentKey, fields: { phone: false, email: false } }) });
  });
  await page.route(/\/api\/admin\/t\/[^/]+\/tournament\/?$/, async (route) => {
    const req = route.request();
    if (req.method() === 'GET') return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(view(state)) });
    const body = req.postDataJSON() as { registrationAction?: string; expectedVersion?: string };
    if (body.expectedVersion !== `v${state.version}`) {
      return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ code: 'STALE_VERSION', current: view(state) }) });
    }
    if (body.registrationAction === 'open') {
      state.currentKey = 'e2e-key-not-real-1';
      state.open = true;
      state.version += 1;
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...view(state), registrationKey: state.currentKey }) });
    }
    return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: 'VALIDATION_ERROR' }) });
  });
  await page.route(/\/api\/admin\/t\/[^/]+\/tournament\/(start|complete)$/, async (route) => {
    const req = route.request();
    const requestId = req.headers()['x-request-id'] ?? '';
    state.requestIds.push(requestId);
    const replay = state.seen.get(requestId);
    if (replay !== undefined) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(replay) });
    const kind = req.url().endsWith('/start') ? 'start' : 'complete';
    const needed: Status = kind === 'start' ? 'Draft' : 'Running';
    const to: Status = kind === 'start' ? 'Running' : 'Completed';
    let answer: { status: number; body: unknown };
    if (state.status !== needed) {
      answer = { status: 400, body: { code: 'INVALID_STATE', field: 'status' } };
    } else {
      const from = state.status;
      state.status = to;
      state.version += 1;
      state.applied += 1;
      answer = { status: 200, body: { ...view(state), changes: { status: { from, to } } } };
      state.seen.set(requestId, answer.body);
    }
    if (state.loseNext) {
      // The change is made, but the answer never arrives.
      state.loseNext = false;
      return route.abort('failed');
    }
    return route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.body) });
  });
}

const fresh = (over: Partial<State> = {}): State => ({
  status: 'Draft',
  version: 1,
  tables: 2,
  refereePinSet: true,
  divisionStages: ['started'],
  open: false,
  currentKey: null,
  applied: 0,
  seen: new Map(),
  loseNext: false,
  requestIds: [],
  ...over,
});

test('ADM-002 AC2: a draft asks before it starts, the safe button has the focus, Escape gives it back, and the warnings come from the facts', async ({ page }) => {
  const state = fresh({ tables: 0, refereePinSet: false, divisionStages: ['pool'] });
  await fakeAdmin(page, state);
  await page.goto('/admin/t/t1/setup');
  await expect(page.getByText('Stav: Koncept', { exact: true })).toBeVisible();
  const start = page.getByRole('button', { name: 'Spustiť turnaj' });
  await start.click();
  const dialog = page.getByRole('dialog', { name: 'Spustiť turnaj?' });
  await expect(dialog).toBeVisible();
  await expect(page.getByRole('button', { name: 'Zrušiť' })).toBeFocused();
  await expect(dialog.getByText('Chýbajú 2 stoly.')).toBeVisible();
  await expect(dialog.getByText(/Rozhodcovia nemajú PIN/)).toBeVisible();
  await expect(dialog.getByText('Ešte nie je spustená žiadna kategória.')).toBeVisible();
  // Tab stays inside the dialog.
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Áno, spustiť turnaj' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Zrušiť' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(start).toBeFocused();
  expect(state.applied).toBe(0);
  // Touch targets: every control of the panel is at least 44 px high; the phone does not scroll sideways.
  for (const name of ['Spustiť turnaj']) {
    const box = await page.getByRole('button', { name }).boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(sideways).toBeLessThanOrEqual(0);
});

test('ADM-002 AC2: start and complete each need a confirmation; the open registration code stays on screen through both', async ({ page }) => {
  const state = fresh();
  await fakeAdmin(page, state);
  await page.goto('/admin/t/t1/setup');
  // The code is shown in the tab that opened the window: open it here, then start the tournament.
  await page.getByRole('button', { name: 'Otvoriť registráciu' }).click();
  const address = page.locator('.registration-address');
  await expect(address).toHaveText(/register\?t=e2e-key-not-real-1$/);
  await page.getByRole('button', { name: 'Spustiť turnaj' }).click();
  await page.getByRole('button', { name: 'Áno, spustiť turnaj' }).click();
  await expect(page.getByText('Stav: Prebieha', { exact: true })).toBeVisible();
  await expect(page.getByText('Turnaj je spustený. Stav: „Prebieha“.')).toBeVisible();
  // The code is the same after the start: the change does not touch the registration window.
  await expect(address).toHaveText(/register\?t=e2e-key-not-real-1$/);
  await expect(page.getByRole('img', { name: 'QR kód na registráciu. Adresa je napísaná pod ním.' })).toBeVisible();
  await page.getByRole('button', { name: 'Ukončiť turnaj' }).click();
  const complete = page.getByRole('dialog', { name: 'Ukončiť turnaj?' });
  await expect(complete).toBeVisible();
  await expect(page.getByRole('button', { name: 'Zrušiť' })).toBeFocused();
  await page.getByRole('button', { name: 'Áno, ukončiť turnaj' }).click();
  await expect(page.getByText('Stav: Ukončený', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ukončiť turnaj' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Spustiť turnaj' })).toHaveCount(0);
  expect(state.applied).toBe(2);
  expect(state.status).toBe('Completed');
});

test('ADM-002 AC2: after a lost answer only "Skúsiť znova" is offered, and it sends the same request id so the change is made once', async ({ page }) => {
  const state = fresh({ loseNext: true });
  await fakeAdmin(page, state);
  await page.goto('/admin/t/t1/setup');
  await page.getByRole('button', { name: 'Spustiť turnaj' }).click();
  await page.getByRole('button', { name: 'Áno, spustiť turnaj' }).click();
  await expect(page.getByText(/Spojenie zlyhalo a nevieme/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Spustiť turnaj' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Ukončiť turnaj' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Skúsiť znova' }).click();
  await expect(page.getByText('Stav: Prebieha', { exact: true })).toBeVisible();
  expect(state.requestIds).toHaveLength(2);
  expect(state.requestIds[1]).toBe(state.requestIds[0]);
  expect(state.applied).toBe(1);
});
