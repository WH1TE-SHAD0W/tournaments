import { expect as baseExpect, test, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

// Synthetic entries (Slovak sample names, docs/05-slovak.md; example.test addresses). The before and after values carry
// a token hash, a PIN and a key on purpose: the screen must never show them (ADM-005 AC3).
const MATCH = '11111111-1111-4111-8111-111111111111';
const PLAYER = '22222222-2222-4222-8222-222222222222';

interface FakeEntry {
  id: string;
  who: string;
  what: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  matchId: string | null;
  playerId: string | null;
  createdAt: string;
}

function makeEntries(count: number): FakeEntry[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `e${String(index).padStart(3, '0')}`,
    who: 'admin@example.test',
    what: index % 2 === 0 ? 'match.walkover' : 'player.accept',
    before: { personalTokenHash: 'hash-not-real', pin: '4711' },
    after: { registrationKey: 'key-not-real' },
    matchId: index === 0 ? MATCH : null,
    playerId: index === 1 ? PLAYER : null,
    createdAt: new Date(Date.UTC(2026, 11, 20, 9, 0, 0) + index * 60_000).toISOString(),
  }));
}

const PLAYERS = [
  {
    id: PLAYER,
    name: 'Lucia Szabová',
    age: 30,
    sex: 'F',
    status: 'active',
    source: 'qr',
    divisionId: null,
    phone: '+421 900 000 001',
    email: 'lucia@example.test',
    createdAt: null,
  },
];
const MATCHES = [
  {
    id: MATCH,
    stage: 'group',
    round: 1,
    status: 'finished',
    called: false,
    playerA: { id: 'p1', name: 'Mária Kováčová' },
    playerB: { id: 'p2', name: 'Peter Novák' },
    sets: [],
    setsWonA: 2,
    setsWonB: 0,
    winnerId: 'p1',
    tableLabel: 'Stôl 1',
    divisionId: 'd1',
    divisionName: 'Ženy',
    groupName: 'A',
  },
];

/** Fake server for the log: the list is filtered, newest first and paged as the server does (ADM-005 AC2). */
async function fakeServer(page: Page, opts: { entries?: FakeEntry[]; auditStatus?: number } = {}) {
  const db = opts.entries ?? makeEntries(3);
  await page.route('**/api/auth/get-session', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ session: { id: 's' }, user: { id: 'u', name: 'Správca Test' } }),
    }),
  );
  await page.route(/\/api\/admin\/(t\/[^/]+\/)?play\/matches/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ matches: MATCHES, total: MATCHES.length, limit: 100, offset: 0 }),
    }),
  );
  await page.route('**/api/admin/t/*/players**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ players: PLAYERS }),
    }),
  );
  await page.route('**/api/admin/t/*/audit**', (route) => {
    if (opts.auditStatus)
      return route.fulfill({
        status: opts.auditStatus,
        contentType: 'application/json',
        body: JSON.stringify({ code: 'INTERNAL_ERROR' }),
      });
    const url = new URL(route.request().url());
    const kind = url.searchParams.get('kind');
    const matchId = url.searchParams.get('matchId');
    const playerId = url.searchParams.get('playerId');
    const limit = Number(url.searchParams.get('limit') ?? 50);
    const offset = Number(url.searchParams.get('offset') ?? 0);
    const sorted = db
      .filter(
        (e) =>
          (!kind || e.what === kind) &&
          (!matchId || e.matchId === matchId) &&
          (!playerId || e.playerId === playerId),
      )
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        entries: sorted.slice(offset, offset + limit),
        total: sorted.length,
        limit,
        offset,
      }),
    });
  });
}

const rows = (page: Page) => page.getByRole('list', { name: 'Zoznam zmien' }).getByRole('listitem');

test('ADM-005 AC2: the log shows the newest entry first, with its kind and who did it', async ({
  page,
}) => {
  await fakeServer(page, { entries: makeEntries(3) });
  await page.goto('/admin/t/t1/audit');
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).first()).toContainText('Kontumácia zápasu');
  await expect(rows(page).first()).toContainText('admin@example.test');
  await expect(page.getByText('3 záznamy')).toBeVisible();
  const body = await page.locator('body').innerText();
  expect(body).not.toContain('hash-not-real');
  expect(body).not.toContain('key-not-real');
  expect(body).not.toContain('4711');
});

test('ADM-005 AC2: the log pages through 50 entries at a time, newest first, and the page does not scroll sideways', async ({
  page,
}, testInfo) => {
  await fakeServer(page, { entries: makeEntries(60) });
  await page.goto('/admin/t/t1/audit');
  await expect(rows(page)).toHaveCount(50);
  await expect(page.getByText('Strana 1 z 2')).toBeVisible();
  await page.getByRole('button', { name: 'Staršie' }).click();
  await expect(rows(page)).toHaveCount(10);
  await expect(page.getByText('Strana 2 z 2')).toBeVisible();
  if (testInfo.project.name === 'phone-webkit') {
    expect(
      (await page.getByRole('button', { name: 'Novšie' }).boundingBox())!.height,
    ).toBeGreaterThanOrEqual(44);
  }
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('ADM-005 AC2: the kind filter shows only that kind, and clearing it brings every entry back', async ({
  page,
}) => {
  await fakeServer(page, { entries: makeEntries(6) });
  await page.goto('/admin/t/t1/audit');
  await expect(rows(page)).toHaveCount(6);
  await page.getByLabel('Filtrovať podľa druhu zmeny').selectOption('player.accept');
  await expect(rows(page)).toHaveCount(3);
  await expect(rows(page).first()).toContainText('Hráč prijatý do turnaja');
  await page.getByRole('button', { name: 'Zrušiť filtre' }).click();
  await expect(rows(page)).toHaveCount(6);
});

test('ADM-005 AC2: the match and the player filters narrow the log to their entries', async ({
  page,
}) => {
  await fakeServer(page, { entries: makeEntries(6) });
  await page.goto('/admin/t/t1/audit');
  await expect(rows(page)).toHaveCount(6);
  await page
    .getByLabel('Filtrovať podľa zápasu')
    .selectOption({ label: 'Ženy: Mária Kováčová – Peter Novák' });
  await expect(rows(page)).toHaveCount(1);
  await page.getByLabel('Filtrovať podľa hráča').selectOption({ label: 'Lucia Szabová' });
  await expect(page.getByText('Žiadne záznamy pre tieto filtre')).toBeVisible();
});

test('ADM-005 AC2: an empty log says so, and a failed read says so with a retry', async ({
  page,
}) => {
  await fakeServer(page, { entries: [] });
  await page.goto('/admin/t/t1/audit');
  await expect(page.getByText('Zatiaľ žiadne zmeny')).toBeVisible();
});

test('ADM-005 AC2: a failed read shows the error with a retry button', async ({ page }) => {
  await fakeServer(page, { auditStatus: 500 });
  await page.goto('/admin/t/t1/audit');
  await expect(page.getByRole('alert')).toContainText('Záznam sa nepodarilo načítať.');
  await expect(page.getByRole('button', { name: 'Skúsiť znova' })).toBeVisible();
});
