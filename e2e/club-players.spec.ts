import { expect as baseExpect, test, type Page, type Route } from '@playwright/test';

// Club players (ADM-018, #1323) at phone (390x844) and TV/desktop (1920x1080) size: the admin's row toggle and the
// public "MIMO POSTUPU" mark. Route mocks only; names are synthetic (docs/05-slovak.md).
const expect = baseExpect.configure({ timeout: 15000 });

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function adminServer(page: Page, opts: { refuse?: boolean } = {}) {
  const db = [
    { id: 'p1', name: 'Ján Varga', age: 12, sex: 'M', phone: null, email: null, status: 'active', source: 'admin', divisionId: null, clubPlayer: false },
    { id: 'p2', name: 'Mária Kováčová', age: 34, sex: 'F', phone: null, email: null, status: 'active', source: 'qr', divisionId: null, clubPlayer: false },
  ];
  const puts: Array<{ id: string; body: unknown; requestId: string | null }> = [];
  await page.route('**/api/auth/get-session', (route) => json(route, 200, { session: { id: 's' }, user: { id: 'u', name: 'Správca Test' } }));
  await page.route('**/api/public/tournament', (route) => json(route, 200, { name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] }));
  await page.route('**/api/admin/t/*/players**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const club = /\/players\/([^/]+)\/club-player$/.exec(path);
    if (club && request.method() === 'PUT') {
      const body = request.postDataJSON() as { clubPlayer: boolean };
      puts.push({ id: club[1]!, body, requestId: request.headers()['x-request-id'] ?? null });
      if (opts.refuse) return json(route, 409, { code: 'INVALID_STATE', field: 'clubPlayer' });
      const target = db.find((p) => p.id === club[1])!;
      target.clubPlayer = body.clubPlayer;
      return json(route, 200, { player: target });
    }
    if (path.endsWith('/duplicates')) return json(route, 200, { pairs: [] });
    return json(route, 200, { players: db });
  });
  return { puts };
}

test('ADM-018 AC1: the admin marks a club player from the players list; the row shows the mark', async ({ page }) => {
  const { puts } = await adminServer(page);
  await page.goto('/admin/t/t1/players');
  const row = page.getByRole('row', { name: /Ján Varga/ });
  const toggle = row.getByRole('button', { name: 'Registrovaný hráč klubu: Ján Varga' });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  const box = await toggle.boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(row.getByText('Registrovaný hráč klubu', { exact: true })).toBeVisible();
  expect(puts).toEqual([{ id: 'p1', body: { clubPlayer: true }, requestId: expect.any(String) }]);
});

test('ADM-018 Default: after the bracket is confirmed the refusal is said in text', async ({ page }) => {
  await adminServer(page, { refuse: true });
  await page.goto('/admin/t/t1/players');
  const row = page.getByRole('row', { name: /Ján Varga/ });
  await row.getByRole('button', { name: 'Registrovaný hráč klubu: Ján Varga' }).click();
  await expect(row.getByRole('alert')).toHaveText('Po potvrdení pavúka sa to už zmeniť nedá.');
  await expect(row.getByRole('button', { name: 'Registrovaný hráč klubu: Ján Varga' })).toHaveAttribute('aria-pressed', 'false');
});

const standingRow = (position: number, playerId: string, name: string, ineligible = false) => ({
  position, tied: false, playerId, name, played: 2, won: 3 - position, lost: position - 1, points: 5 - position,
  setsFor: 4 - position, setsAgainst: position, pointsFor: 60, pointsAgainst: 50, ineligible,
});

test('DSH-004 AC3 / PRV-001 AC5: the public Groups tab shows MIMO POSTUPU on the club player, POSTUPUJE on the next player, never "klub"', async ({ page }) => {
  await page.routeWebSocket(/\/ws/, (ws) => ws.close());
  await page.route(/\/api\/public\/t\/e2e\/tournament/, (route) => json(route, 200, { name: 'Rally Open', date: '2026-12-29', venue: 'Bratislava', divisions: [] }));
  await page.route(/\/api\/public\/t\/e2e\/tables(\?|$)/, (route) => json(route, 200, { tables: [] }));
  await page.route(/\/api\/public\/t\/e2e\/standings(\?|$)/, (route) => json(route, 200, {
    divisions: [{
      id: 'd1', name: 'Ženy', stage: 'group_stage',
      qualifiers: { mode: 'per_group', count: 1, status: 'final', qualified: ['p2'], tied: [] },
      groups: [{ id: 'g1', name: 'Skupina A', fixtures: [], standings: [standingRow(1, 'p1', 'Mária Kováčová', true), standingRow(2, 'p2', 'Lucia Szabová'), standingRow(3, 'p3', 'Zuzana Balážová')] }],
    }],
  }));
  await page.goto('/t/e2e/groups');
  const table = page.getByRole('table', { name: 'Tabuľka: Ženy, Skupina A' });
  const first = table.getByRole('row').nth(1);
  await expect(first).toContainText('Mária Kováčová');
  await expect(first.getByText('MIMO POSTUPU')).toBeVisible();
  await expect(first.getByText('POSTUPUJE', { exact: true })).toHaveCount(0);
  await expect(table.getByRole('row').nth(2).getByText('POSTUPUJE', { exact: true })).toBeVisible();
  expect(await page.locator('body').innerText()).not.toMatch(/klub/i);
});
