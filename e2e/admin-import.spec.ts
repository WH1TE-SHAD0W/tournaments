import { expect as baseExpect, test, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

// Synthetic players (Slovak sample names, docs/05-slovak.md). The fake server keeps them in memory; each test starts fresh.
interface FakePlayer {
  id: string;
  name: string;
  age: number | null;
  sex: string | null;
  status: string;
  source: string;
  divisionId: string | null;
  createdAt: string;
}

const START: FakePlayer[] = [
  { id: 'p1', name: 'Mária Kováčová', age: 34, sex: 'F', status: 'active', source: 'qr', divisionId: null, createdAt: '2026-12-01T08:00:00Z' },
  { id: 'p2', name: 'Peter Novák', age: 40, sex: 'M', status: 'active', source: 'qr', divisionId: null, createdAt: '2026-12-01T09:00:00Z' },
];

const fold = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const SEX: Record<string, 'M' | 'F' | 'other'> = { m: 'M', muz: 'M', f: 'F', zena: 'F', z: 'F', other: 'other', ine: 'other' };

/**
 * A small stand-in for the server's preview and save (REG-007 AC2): the header, the three cells, the age range, the sex words
 * and the parent confirmation for players under 16; a row with the same name, age and sex as a player is a possible duplicate.
 */
interface PreviewRow {
  rowNumber: number;
  name: string;
  age: number | null;
  sex: string | null;
  status: string;
  reason?: string;
  matchesPlayerId?: string;
}

function classify(content: string, parentConfirmed: boolean, db: FakePlayer[]): PreviewRow[] {
  const lines = content.split(/\r\n|\n|\r/).filter((line) => line.trim() !== '');
  const body = lines.length > 0 && /^(meno|name)/i.test(fold(lines[0].split(';')[0])) ? lines.slice(1) : lines;
  return body.map((line, index): PreviewRow => {
    const [name = '', ageText = '', sexText = ''] = line.split(/[;\t]/).map((cell) => cell.trim());
    const age = /^\d{1,3}$/.test(ageText) ? Number(ageText) : null;
    const sex = SEX[fold(sexText)] ?? null;
    const base = { rowNumber: index + 1, name, age, sex };
    if (!name || age === null || age < 4 || age > 100) return { ...base, status: 'invalid', reason: 'AGE_INVALID' };
    if (sex === null) return { ...base, status: 'invalid', reason: 'SEX_INVALID' };
    if (age < 16 && !parentConfirmed) return { ...base, status: 'invalid', reason: 'PARENT_CONFIRMATION_REQUIRED' };
    const same = db.find((p) => fold(p.name) === fold(name) && p.age === age && p.sex === sex);
    if (same) return { ...base, status: 'possible_duplicate', reason: 'SAME_NAME_AGE_AS_EXISTING_PLAYER', matchesPlayerId: same.id };
    return { ...base, status: 'valid' };
  });
}

async function fakeServer(page: Page, start: FakePlayer[] = START) {
  const db: FakePlayer[] = start.map((p) => ({ ...p }));
  const saves: string[] = [];
  await page.route('**/api/auth/get-session', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ session: { id: 's' }, user: { id: 'u', name: 'Správca Test' } }) }),
  );
  await page.route('**/api/public/tournament', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] }) }),
  );
  // The list (GET) is the one the screen reads; registered first so that the import routes below take precedence.
  await page.route('**/api/admin/t/*/players**', (route) => {
    if (route.request().method() !== 'GET') return route.fulfill({ status: 405, contentType: 'application/json', body: '{"code":"BAD_REQUEST"}' });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ players: db }) });
  });
  await page.route('**/api/admin/t/*/players/duplicates', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"pairs":[]}' }));
  await page.route('**/api/admin/t/*/players/import/preview', (route) => {
    const body: { content: string; parentConfirmed?: boolean } = route.request().postDataJSON();
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ rows: classify(body.content, body.parentConfirmed === true, db) }) });
  });
  await page.route('**/api/admin/t/*/players/import/execute', (route) => {
    const body: { content: string; parentConfirmed?: boolean } = route.request().postDataJSON();
    saves.push(route.request().headers()['x-request-id'] ?? '');
    const rows = classify(body.content, body.parentConfirmed === true, db);
    const imported = rows.filter((row) => row.status !== 'invalid');
    for (const row of imported) {
      db.push({ id: `n${db.length + 10}`, name: row.name, age: row.age, sex: row.sex, status: 'active', source: 'admin', divisionId: null, createdAt: '2026-12-17T10:00:00Z' });
    }
    const errors = rows.filter((row) => row.status === 'invalid').map((row) => ({ rowNumber: row.rowNumber, reason: row.reason }));
    return route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({ importedCount: imported.length, duplicateCount: imported.filter((row) => row.status === 'possible_duplicate').length, waitlistedCount: 0, errors }),
    });
  });
  return { db, saves };
}

async function openImport(page: Page) {
  await page.goto('/admin/t/t1/players');
  await page.getByRole('button', { name: 'Importovať hráčov' }).click();
  await expect(page.getByRole('dialog', { name: 'Importovať hráčov' })).toBeVisible();
}

test('REG-007 AC2: a pasted list is previewed row by row, then saved after the confirmation', async ({ page }) => {
  await fakeServer(page);
  await openImport(page);
  await page.getByLabel('Zoznam hráčov').fill(['Meno;Vek;Pohlavie', 'Mária Kováčová;34;Žena', 'Jozef Horváth;41;muž', 'Lucia Szabová;9;F', 'Peter Novák;x;M'].join('\n'));
  await page.getByRole('button', { name: 'Zobraziť náhľad' }).click();
  await expect(page.getByText('Riadkov: 4. V poriadku: 1. Možné duplicity: 1. Neplatné: 2. Pridá sa: 2.')).toBeVisible();
  const table = page.getByRole('region', { name: 'Náhľad riadkov' });
  await expect(table).toContainText('Možná duplicita, pridá sa: rovnaký ako hráč Mária Kováčová.');
  await expect(table).toContainText('Hráč má menej ako 16 rokov.');
  await page.getByRole('button', { name: 'Pokračovať' }).click();
  await expect(page.getByText('Pridajú sa 2 hráči.')).toBeVisible();
  await expect(page.getByText('Vynechajú sa 2 neplatné riadky.')).toBeVisible();
  await page.getByRole('button', { name: 'Importovať 2 hráčov' }).click();
  await expect(page.getByText('Importovaných hráčov: 2. Z toho možné duplicity: 1.')).toBeVisible();
  // The lists are read again: the imported rows are on the screen behind the dialog.
  await page.getByRole('button', { name: 'Zavrieť', exact: true }).click();
  await expect(page.getByRole('row', { name: /Jozef Horváth/ })).toBeVisible();
  await expect(page.getByText('Zobrazení 4 hráči')).toBeVisible();
});

test('REG-007 AC2: 70 rows with long names fit the screen, and Escape asks before a text is dropped', async ({ page }) => {
  await fakeServer(page);
  await openImport(page);
  const rows = Array.from({ length: 70 }, (_, i) => `Veľmi dlhé slovenské meno hráča číslo ${i + 1} Ľudmila Kráľovičová-Hrušková;${20 + (i % 40)};${i % 2 ? 'M' : 'F'}`);
  await page.getByLabel('Zoznam hráčov').fill(rows.join('\n'));
  await page.getByRole('button', { name: 'Zobraziť náhľad' }).click();
  await expect(page.getByText('Riadkov: 70. V poriadku: 70.')).toBeVisible();
  // The dialog itself fits the screen: its box is inside the viewport and its next button can be reached.
  const viewport = page.viewportSize();
  const box = await page.getByRole('dialog', { name: 'Importovať hráčov' }).boundingBox();
  expect(viewport).not.toBeNull();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport!.width + 1);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport!.height + 1);
  await expect(page.getByRole('region', { name: 'Náhľad riadkov' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('alertdialog', { name: 'Zatvoriť bez importu?' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Zostať' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('alertdialog', { name: 'Zatvoriť bez importu?' })).toBeHidden();
  await expect(page.getByRole('dialog', { name: 'Importovať hráčov' })).toBeVisible();
});

test('REG-004 AC3: players who share a name are listed in a closed summary, and the edit form opens from there', async ({ page }) => {
  await fakeServer(page, [
    { id: 's1', name: 'Martin Tóth', age: 9, sex: 'M', status: 'active', source: 'qr', divisionId: null, createdAt: '2026-12-02T08:00:00Z' },
    { id: 's2', name: 'martin  toth', age: 41, sex: 'F', status: 'waitlist', source: 'admin', divisionId: null, createdAt: '2026-12-03T08:00:00Z' },
    ...START,
  ]);
  await page.goto('/admin/t/t1/players');
  const summary = page.getByText('Hráči s rovnakým menom: 1 skupina');
  await expect(summary).toBeVisible();
  await expect(page.getByText('Rovnaké meno, rozlíšte ich, napríklad „ml.“')).toBeHidden();
  await summary.click();
  await expect(page.getByText('Rovnaké meno, rozlíšte ich, napríklad „ml.“')).toBeVisible();
  const shared = page.getByRole('region', { name: 'Hráči s rovnakým menom' });
  await expect(shared.getByText('Na čakacej listine')).toBeVisible();
  await shared.getByRole('button', { name: /Upraviť hráča/ }).last().click();
  await expect(page.getByRole('heading', { name: 'Upraviť hráča' })).toBeVisible();
});
