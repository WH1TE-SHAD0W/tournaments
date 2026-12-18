import { expect, test, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expectWait = expect.configure({ timeout: 15000 });

type FakePlayer = {
  id: string;
  name: string;
  age: number | null;
  sex: string | null;
  phone: string | null;
  email: string | null;
  personalTokenHash: string;
  status: string;
  source: string;
  divisionId: string | null;
  divisionManual: boolean;
  isDuplicate: boolean;
  createdAt: string;
  updatedAt: string;
};

// Synthetic players (Slovak sample names, docs/05-slovak.md). The contact fields are filled on purpose: the review shows
// age and sex to the admin, never the contact fields (ADM-003 AC1).
const base = { phone: '+421 900 000 001', email: 'review@example.test', personalTokenHash: 'hash-not-real', isDuplicate: false, divisionManual: false, updatedAt: '2026-12-01T08:00:00.000Z' };
const PLAYERS: FakePlayer[] = [
  { ...base, id: 'p1', name: 'Mária Kováčová', age: 34, sex: 'F', status: 'active', source: 'qr', divisionId: 'd1', createdAt: '2026-12-01T08:00:00.000Z' },
  { ...base, id: 'p2', name: 'Lucia Horváthová', age: 29, sex: 'F', status: 'pending', source: 'qr', divisionId: null, createdAt: '2026-12-03T09:00:00.000Z' },
  { ...base, id: 'p3', name: 'Ján Varga', age: 12, sex: 'M', status: 'waitlist', source: 'qr', divisionId: null, createdAt: '2026-12-02T09:00:00.000Z' },
];
const DIVISIONS = [{ id: 'd1', name: 'Muži 18–35', stage: 'groups' }];

// Better Auth shapes (dist/api/routes/session.mjs): get-session answers {session, user} or null.
// The list and the accept share one mutable copy of the players, so a refresh shows what was saved.
async function fakeServer(page: Page, opts: { players?: FakePlayer[]; full?: boolean } = {}) {
  const db: FakePlayer[] = (opts.players ?? PLAYERS).map((p) => ({ ...p }));
  await page.route('**/api/auth/get-session', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ session: { id: 's' }, user: { id: 'u', name: 'Správca Test' } }) }),
  );
  await page.route('**/api/public/tournament', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: DIVISIONS }) }),
  );
  await page.route('**/api/admin/t/*/players**', async (route) => {
    const request = route.request();
    const accept = /\/api\/admin\/t\/[^/]+\/players\/([^/]+)\/accept$/.exec(new URL(request.url()).pathname);
    if (request.method() === 'POST' && accept) {
      if (opts.full) return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ code: 'REGISTRATION_FULL' }) });
      const target = db.find((p) => p.id === accept[1]);
      if (!target) return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'NOT_FOUND' }) });
      target.status = 'active';
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ player: { id: target.id, status: target.status } }) });
    }
    const url = new URL(request.url());
    const q = (url.searchParams.get('q') ?? '').toLowerCase();
    const list = db.filter((p) => p.name.toLowerCase().includes(q));
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ players: list }) });
  });
  await page.route('**/api/admin/t/*/players/duplicates', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"pairs":[]}' }));
}

const reviewItems = (page: Page) => page.locator('li.admin-review-item');

test('REG-005 AC2: the review lists the waiting players, oldest first, with the count and no contact fields', async ({ page }) => {
  await fakeServer(page);
  await page.goto('/admin/t/t1/players');
  await expectWait(page.getByRole('heading', { name: 'Na rozhodnutie čakajú 2 hráči.' })).toBeVisible();
  await expect(reviewItems(page)).toHaveCount(2);
  await expect(reviewItems(page).first()).toContainText('Ján Varga');
  const body = await page.locator('body').innerText();
  expect(body).not.toContain('+421');
  expect(body).not.toContain('review@example.test');
  expect(body).not.toContain('hash-not-real');
});

test('REG-005 AC2: accepting a waiting player moves him to the table as active and names him in the notice', async ({ page }) => {
  await fakeServer(page);
  await page.goto('/admin/t/t1/players');
  await expectWait(reviewItems(page).first().getByRole('button', { name: /^Prijať hráča/ })).toBeVisible();
  await reviewItems(page).first().getByRole('button', { name: /^Prijať hráča/ }).click();
  await expect(page.getByText('Hráč bol prijatý do turnaja: Ján Varga.')).toBeFocused();
  await expect(reviewItems(page)).toHaveCount(1);
  await expect(page.getByRole('row', { name: /Ján Varga/ })).toContainText('Aktívny');
});

test('REG-005 AC2: a full cap is said in the row, and the button stays for a later try', async ({ page }) => {
  await fakeServer(page, { full: true });
  await page.goto('/admin/t/t1/players');
  await expectWait(reviewItems(page).first().getByRole('button', { name: /^Prijať hráča/ })).toBeVisible();
  await reviewItems(page).first().getByRole('button', { name: /^Prijať hráča/ }).click();
  await expect(reviewItems(page).first().getByRole('alert')).toContainText('Turnaj je plný');
  await expect(reviewItems(page).first().getByRole('button', { name: /^Prijať hráča/ })).toBeEnabled();
});

test('REG-005 AC2: the review buttons are 44 px high and the page does not scroll sideways', async ({ page }, testInfo) => {
  await fakeServer(page);
  await page.goto('/admin/t/t1/players');
  await expectWait(reviewItems(page).first()).toBeVisible();
  const button = reviewItems(page).first().getByRole('button', { name: /^Prijať hráča/ });
  expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  if (testInfo.project.name === 'phone-webkit') {
    expect((await reviewItems(page).first().getByRole('button', { name: 'Neprijať' }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
