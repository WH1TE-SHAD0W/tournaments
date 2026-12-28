import { expect as baseExpect, test, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

// Synthetic people only (Slovak sample names, docs/05-slovak.md; example.test addresses).
const person = (number: string, extra: Record<string, unknown> = {}) => ({
  number,
  name: 'Vlček Ján',
  birthYear: 1990,
  club: 'STK Ukážka',
  licenceUntil: '2027-06-30',
  licence: 'active',
  likely: false,
  notes: [],
  registerUrl: `https://register.example.test/${number}`,
  ...extra,
});

const PLAYER = {
  id: 'p1',
  name: 'Ján Vlček',
  age: 36,
  sex: 'M',
  status: 'active',
  memberState: 'off',
  state: 'found',
  reason: null,
  group: 'to_check',
  clarity: 'unclear',
  flag: 'unclear',
  decision: null,
  decidedNumbers: [],
  checkedAt: '2026-12-28T18:42:00.000Z',
  autoCheck: true,
  licenceOverride: null,
  licence: { status: 'several', until: null, byHand: false },
  foundCount: 2,
  people: [person('00001'), person('00002', { birthYear: 2012, licence: 'inactive', licenceUntil: '2025-06-30', notes: ['BIRTH_YEAR'] })],
};

async function fakeServer(page: Page) {
  const writes: string[] = [];
  await page.route('**/api/auth/get-session', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ session: { id: 's' }, user: { id: 'u', name: 'Správca Test', email: 'admin@example.test' } }),
    }),
  );
  await page.route('**/api/admin/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (!path.startsWith('/api/admin/t/t1/detections')) return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    if (request.method() !== 'GET') writes.push(path);
    const queue = { state: 'idle', waitUntil: null, checked: 1, total: 1 };
    const body = request.method() === 'GET' ? { detectionOn: true, available: true, registerUrl: 'https://register.example.test/', queue, players: [PLAYER] } : { queue };
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  return { writes };
}

test('DET-006 AC1, AC3, AC8, AC10: the section follows "Hráči", shows the evidence and fits a phone', async ({ page }) => {
  const { writes } = await fakeServer(page);
  await page.goto('/admin/t/t1/detections');

  await expect(page.getByText('Overených 1 / 1')).toBeVisible();
  await expect(page.getByRole('rowheader', { name: /Ján Vlček/ })).toBeVisible();
  await expect(page.getByText('č. 00002 · 2012 · STK Ukážka')).toBeVisible();
  await expect(page.getByText('Ročník nesedí')).toBeVisible();

  const links = await page.getByRole('navigation', { name: /.+/ }).filter({ visible: true }).first().getByRole('link').allTextContents();
  expect(links.indexOf('Detekcie')).toBe(links.indexOf('Hráči') + 1);

  // AC8: no sideways scroll of the page, and every button, switch and link is at least 44 px tall.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  const section = page.locator('.detection-screen');
  for (const control of await section.locator('button, a, .detection-switch, input[type="search"], select').all()) {
    const box = await control.boundingBox();
    const tall = await control.evaluate((el) => (el.matches('input[type="search"]') ? el.parentElement! : el).getBoundingClientRect().height);
    if (box) expect(tall).toBeGreaterThanOrEqual(43.5);
  }

  await page.getByRole('button', { name: 'Spustiť teraz' }).click();
  await expect.poll(() => writes).toEqual(['/api/admin/t/t1/detections/run']);
});
