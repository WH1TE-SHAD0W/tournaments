import { expect as baseExpect, test, type Page } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

interface Division { id: string; name: string; minAge: number; maxAge: number; sexRule: 'any' | 'male' | 'female'; stage: string }
type Change = Partial<Pick<Division, 'minAge' | 'maxAge' | 'sexRule'>>;

// Synthetic data only: the divisions and player ids are made up for this test.
function freshState() {
  const divisions: Division[] = [
    { id: 'd-deti', name: 'Deti', minAge: 0, maxAge: 17, sexRule: 'any', stage: 'pool' },
    { id: 'd-seniori', name: 'Seniori', minAge: 66, maxAge: 120, sexRule: 'male', stage: 'pool' },
    { id: 'd-zeny', name: 'Ženy', minAge: 18, maxAge: 120, sexRule: 'female', stage: 'group_stage' },
  ];
  return { divisions, players: [] as Array<{ id: string; divisionId: string | null; status: string }> };
}

interface Fake {
  state: ReturnType<typeof freshState>;
  /** Every PATCH body that reached the server, in order. */
  patches: Change[];
  /** When set, the next PATCH answers with this refusal (and, for MATCH_LOCKED, the division is closed first). */
  nextRefusal: null | { status: number; code: string; field?: string; closeFirst?: boolean };
}

// Better Auth shapes (see admin-console.spec.ts); the divisions endpoints answer from `fake.state` like the server.
async function fakeAdmin(page: Page, fake: Fake) {
  await page.route('**/api/auth/get-session', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ session: { id: 's' }, user: { id: 'u', name: 'Správca Test' } }) }),
  );
  await page.route('**/api/public/tournament', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] }) }),
  );
  await page.route('**/api/admin/players', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ players: fake.state.players }) }),
  );
  await page.route('**/api/admin/divisions**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const json = (status: number, payload: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });

    if (req.method() === 'GET' && path === '/api/admin/divisions') return json(200, fake.state.divisions.map((d) => ({ ...d, groupSize: 4, groupCount: null, qualifiersCount: 2, bracketMode: 'byes', tieDecider: 'head_to_head', bestOfOverrides: {}, startTime: null })));

    if (req.method() === 'PATCH' && path.startsWith('/api/admin/divisions/')) {
      const id = path.split('/').pop()!;
      const change = req.postDataJSON() as Change;
      fake.patches.push(change);
      const refusal = fake.nextRefusal;
      fake.nextRefusal = null;
      if (refusal) {
        if (refusal.closeFirst) fake.state.divisions = fake.state.divisions.map((d) => (d.id === id ? { ...d, stage: 'group_stage' } : d));
        return json(refusal.status, { code: refusal.code, ...(refusal.field ? { field: refusal.field } : {}) });
      }
      const found = fake.state.divisions.find((d) => d.id === id);
      if (found) Object.assign(found, change);
      return json(200, found ?? {});
    }
    return json(404, { code: 'NOT_FOUND' });
  });
}

function freshFake(): Fake {
  return { state: freshState(), patches: [], nextRefusal: null };
}

test('DIV-001 AC2: the admin changes the upper age and the sex rule, only the changed field is sent, and the card shows the saved rule', async ({ page }) => {
  const fake = freshFake();
  await fakeAdmin(page, fake);
  await page.goto('/admin/divisions');
  const deti = page.getByRole('region', { name: 'Deti', exact: true });
  await expect(deti.getByText('Vek 0–17 · Bez rozdielu')).toBeVisible();

  await deti.getByRole('button', { name: 'Upraviť pravidlá' }).click();
  await expect(deti.getByLabel('OD VEKU')).toBeFocused();
  await deti.getByLabel('DO VEKU').fill('15');
  await deti.getByLabel('Pohlavie').selectOption('female');
  await deti.getByRole('button', { name: 'Uložiť pravidlá' }).click();

  await expect(page.getByRole('status').filter({ hasText: 'Pravidlá kategórie boli uložené.' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Deti', exact: true }).getByText('Vek 0–15 · Ženy')).toBeVisible();
  expect(fake.patches).toEqual([{ maxAge: 15, sexRule: 'female' }]);
});

test('DIV-001 AC2: a lower age above the upper age is refused at the field and nothing is sent', async ({ page }) => {
  const fake = freshFake();
  await fakeAdmin(page, fake);
  await page.goto('/admin/divisions');
  const deti = page.getByRole('region', { name: 'Deti', exact: true });
  await deti.getByRole('button', { name: 'Upraviť pravidlá' }).click();
  await deti.getByLabel('OD VEKU').fill('40');
  await deti.getByLabel('DO VEKU').fill('35');
  await deti.getByRole('button', { name: 'Uložiť pravidlá' }).click();

  await expect(deti.getByText('Najnižší vek nesmie byť vyšší ako najvyšší.')).toBeVisible();
  await expect(deti.getByLabel('OD VEKU')).toHaveAttribute('aria-invalid', 'true');
  await expect(deti.getByLabel('OD VEKU')).toHaveValue('40');
  expect(fake.patches).toEqual([]);
});

test('DIV-001 AC2: a division with no upper limit reads "a viac" and the open end can be closed with a typed age', async ({ page }) => {
  const fake = freshFake();
  await fakeAdmin(page, fake);
  await page.goto('/admin/divisions');
  const seniori = page.getByRole('region', { name: 'Seniori', exact: true });
  // The stored maximum 120 is shown as open, never as a range ending at 120.
  await expect(seniori.getByText('Vek 66 a viac · Muži')).toBeVisible();
  await expect(seniori.getByText('66–120')).toHaveCount(0);

  await seniori.getByRole('button', { name: 'Upraviť pravidlá' }).click();
  await expect(seniori.getByText('Bez hornej hranice').first()).toBeVisible();
  await seniori.getByRole('checkbox', { name: 'Bez hornej hranice' }).uncheck();
  await seniori.getByLabel('DO VEKU').fill('70');
  await seniori.getByRole('button', { name: 'Uložiť pravidlá' }).click();

  await expect(page.getByRole('region', { name: 'Seniori', exact: true }).getByText('Vek 66–70 · Muži')).toBeVisible();
  expect(fake.patches).toEqual([{ maxAge: 70 }]);
});

test('DIV-001 AC2: saving without a change sends nothing and says so', async ({ page }) => {
  const fake = freshFake();
  await fakeAdmin(page, fake);
  await page.goto('/admin/divisions');
  const deti = page.getByRole('region', { name: 'Deti', exact: true });
  await deti.getByRole('button', { name: 'Upraviť pravidlá' }).click();
  await deti.getByRole('button', { name: 'Uložiť pravidlá' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Pravidlá sa nezmenili.' })).toBeVisible();
  expect(fake.patches).toEqual([]);
});

test('DIV-001 AC2: a division whose groups are locked offers no rule edit', async ({ page }) => {
  await fakeAdmin(page, freshFake());
  await page.goto('/admin/divisions');
  const zeny = page.getByRole('region', { name: 'Ženy', exact: true });
  await expect(zeny.getByText('Skupiny sú zamknuté.')).toBeVisible();
  await expect(zeny.getByRole('button', { name: 'Upraviť pravidlá' })).toHaveCount(0);
});

test('DIV-001 AC2: the server refuses a closed division, the form closes and the list shows it closed', async ({ page }) => {
  const fake = freshFake();
  await fakeAdmin(page, fake);
  await page.goto('/admin/divisions');
  const deti = page.getByRole('region', { name: 'Deti', exact: true });
  await deti.getByRole('button', { name: 'Upraviť pravidlá' }).click();
  await deti.getByLabel('DO VEKU').fill('15');
  fake.nextRefusal = { status: 409, code: 'MATCH_LOCKED', closeFirst: true };
  await deti.getByRole('button', { name: 'Uložiť pravidlá' }).click();

  await expect(page.getByRole('alert').filter({ hasText: 'Kategória sa medzitým uzavrela a pravidlá sa už nedajú upraviť.' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Deti', exact: true }).getByRole('button', { name: 'Upraviť pravidlá' })).toHaveCount(0);
});

test('DIV-001 AC2: a refused age keeps what was typed and says the range is no longer valid', async ({ page }) => {
  const fake = freshFake();
  await fakeAdmin(page, fake);
  await page.goto('/admin/divisions');
  const deti = page.getByRole('region', { name: 'Deti', exact: true });
  await deti.getByRole('button', { name: 'Upraviť pravidlá' }).click();
  await deti.getByLabel('OD VEKU').fill('10');
  fake.nextRefusal = { status: 400, code: 'VALIDATION_ERROR', field: 'minAge' };
  await deti.getByRole('button', { name: 'Uložiť pravidlá' }).click();

  await expect(page.getByRole('alert').filter({ hasText: 'Najnižší vek nesmie byť vyšší ako najvyšší.' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Deti', exact: true }).getByLabel('OD VEKU')).toHaveValue('10');
});

test('DIV-001 AC2: the rule edit controls are at least 44 px and the screen does not scroll sideways', async ({ page }) => {
  await fakeAdmin(page, freshFake());
  await page.goto('/admin/divisions');
  const deti = page.getByRole('region', { name: 'Deti', exact: true });
  await deti.getByRole('button', { name: 'Upraviť pravidlá' }).click();
  for (const box of [await deti.getByLabel('OD VEKU').boundingBox(), await deti.getByLabel('Pohlavie').boundingBox(), await deti.getByRole('button', { name: 'Uložiť pravidlá' }).boundingBox()]) {
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
