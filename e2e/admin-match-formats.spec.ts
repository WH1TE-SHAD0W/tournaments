import { expect as baseExpect, test, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

// Synthetic data only: a made-up tournament and two made-up divisions.
interface State {
  settings: { matchFormats?: { group?: number; playoffRounds?: Record<string, number> } };
  version: string;
  divisions: Array<{ id: string; name: string; stage: string; bestOfOverrides: Record<string, unknown> }>;
}

function freshState(): State {
  return {
    settings: { matchFormats: { group: 3, playoffRounds: { '1': 5 } } },
    version: 'v1',
    divisions: [
      { id: 'd-deti', name: 'Deti', stage: 'pool', bestOfOverrides: { group: 5, playoffRounds: { '2': 7 } } },
      { id: 'd-zeny', name: 'Ženy', stage: 'group_stage', bestOfOverrides: {} },
    ],
  };
}

// Better Auth session and the admin setup endpoints answer from `state`, the way the server does (DIV-010, ADM-002).
async function fakeAdmin(page: Page, state: State) {
  await page.route('**/api/auth/get-session', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ session: { id: 's' }, user: { id: 'u', name: 'Správca Test' } }) }),
  );
  await page.route('**/api/public/tournament', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] }) }),
  );
  await page.route('**/api/admin/t/*/players**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"players":[]}' }));
  await page.route('**/api/admin/t/*/players/duplicates', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"pairs":[]}' }));
  // ADM-002 item 2: the start and complete answers. These specs never press them, so a refusal is the answer if they are asked.
  await page.route('**/api/admin/t/*/tournament/*', (route) =>
    route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: 'INVALID_STATE', field: 'status' }) }),
  );
  await page.route('**/api/admin/t/*/tournament', async (route) => {
    const req = route.request();
    const json = (status: number, payload: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });
    const view = { name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', status: 'Draft', refereePinSet: true, settings: state.settings, version: state.version };
    if (req.method() === 'GET') return json(200, view);
    const body = req.postDataJSON() as { settings?: { matchFormats?: { group?: number; playoffRounds?: Record<string, number> } }; expectedVersion?: string };
    if (body.expectedVersion !== state.version) return json(409, { code: 'STALE_VERSION' });
    const incoming = body.settings?.matchFormats ?? {};
    const rounds = { ...(state.settings.matchFormats?.playoffRounds ?? {}), ...(incoming.playoffRounds ?? {}) };
    state.settings = { ...state.settings, matchFormats: { ...state.settings.matchFormats, ...incoming, playoffRounds: rounds } };
    state.version = `v${Number(state.version.slice(1)) + 1}`;
    return json(200, { name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', status: 'Draft', refereePinSet: true, settings: state.settings, version: state.version });
  });
  await page.route(/\/api\/admin\/t\/[^/]+\/divisions\/?$/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(state.divisions) }));
  await page.route(/\/api\/admin\/t\/[^/]+\/divisions\/[^/]+$/, async (route) => {
    const req = route.request();
    const id = new URL(req.url()).pathname.split('/').pop()!;
    const found = state.divisions.find((d) => d.id === id);
    if (!found) return route.fulfill({ status: 404, contentType: 'application/json', body: '{"code":"NOT_FOUND"}' });
    if (found.stage !== 'pool') return route.fulfill({ status: 409, contentType: 'application/json', body: '{"code":"MATCH_LOCKED"}' });
    const body = req.postDataJSON() as { bestOfOverrides: string };
    found.bestOfOverrides = JSON.parse(body.bestOfOverrides) as Record<string, unknown>;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(found) });
  });
}

test('DIV-010 AC1: the admin sets the group stage and a playoff round; the saved values show again after reload', async ({ page }) => {
  const state = freshState();
  await fakeAdmin(page, state);
  await page.goto('/admin/t/t1/setup');
  await expect(page.getByRole('heading', { name: 'Počet setov v zápasoch' })).toBeVisible();
  await page.getByLabel('Skupinová fáza').selectOption('5');
  await page.getByLabel('2. kolo').selectOption('7');
  await page.getByRole('button', { name: 'Uložiť formát zápasov' }).click();
  await expect(page.getByText('Formát zápasov je uložený. Platí pre zápasy, ktoré ešte nevznikli.')).toBeVisible();
  expect(state.settings.matchFormats).toEqual({ group: 5, playoffRounds: { '1': 5, '2': 7 } });
  await page.reload();
  await expect(page.getByLabel('Skupinová fáza')).toHaveValue('5');
  await expect(page.getByLabel('2. kolo')).toHaveValue('7');
});

test('DIV-010 AC2: a division keeps its other overrides, and "as the tournament" removes only the one it names', async ({ page }) => {
  const state = freshState();
  await fakeAdmin(page, state);
  await page.goto('/admin/t/t1/setup');
  await page.getByRole('button', { name: 'Upraviť formát Deti' }).click();
  await page.locator('#setup-division-d-deti-2').selectOption('inherit');
  await page.getByRole('button', { name: 'Uložiť formát kategórie' }).click();
  await expect(page.getByText('Formát kategórie Deti je uložený.')).toBeVisible();
  expect(state.divisions[0].bestOfOverrides).toEqual({ group: 5 });
  await expect(page.getByText('Kategória už začala, preto sa jej formát zápasov nedá zmeniť.')).toHaveCount(1);
});
