import { expect as baseExpect, test, type Page, type Locator } from '@playwright/test';

// The first visit to a route makes the dev server compile it; allow for that on a loaded machine.
const expect = baseExpect.configure({ timeout: 15000 });

interface Division { id: string; name: string; minAge: number; maxAge: number; sexRule: 'any' | 'male' | 'female'; stage: string }
type Change = Partial<Pick<Division, 'name' | 'minAge' | 'maxAge' | 'sexRule'>>;

interface Arrival { requestId: string; change: Change }

interface Fake {
  state: { divisions: Division[] };
  /** Every PATCH that reached the fake, in order (a replayed request shows up again). */
  arrivals: Arrival[];
  /**
   * The next PATCH only: `abortBefore` loses the request (nothing stored), `abortAfter` stores it and loses the answer,
   * `closeFirst` moves the division past `pool` before the request is checked (the server then refuses it).
   */
  next: null | 'abortBefore' | 'abortAfter' | 'closeFirst';
  /** The answer of every request that was answered or stored, by request id (the server's idempotency table). */
  replies: Map<string, { status: number; body: unknown }>;
}

// Synthetic data only: the division names are made up for this test.
function freshFake(): Fake {
  return {
    state: {
      divisions: [
        { id: 'd-deti', name: 'Deti', minAge: 0, maxAge: 17, sexRule: 'any', stage: 'pool' },
        { id: 'd-seniori', name: 'Seniori', minAge: 66, maxAge: 120, sexRule: 'male', stage: 'pool' },
        { id: 'd-muzi', name: 'Muži 18–35', minAge: 18, maxAge: 35, sexRule: 'male', stage: 'pool' },
        { id: 'd-zeny', name: 'Ženy', minAge: 18, maxAge: 120, sexRule: 'female', stage: 'group_stage' },
        { id: 'd-zaciatocnici', name: 'Začiatočníci', minAge: 12, maxAge: 16, sexRule: 'any', stage: 'started' },
      ],
    },
    arrivals: [],
    next: null,
    replies: new Map(),
  };
}

// Better Auth shapes (see admin-console.spec.ts). The divisions endpoints answer like the server: the same
// refusals in the same order, the same field for an age range that is refused, and the same replay for a repeated
// request id. A refused or lost request changes nothing, except `abortAfter`, which stores the change first.
async function fakeAdmin(page: Page, fake: Fake) {
  await page.route('**/api/auth/get-session', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ session: { id: 's' }, user: { id: 'u', name: 'Správca Test' } }) }),
  );
  await page.route('**/api/public/tournament', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ name: 'Rally Open', venue: 'Bratislava', date: '2026-12-29', divisions: [] }) }),
  );
  await page.route('**/api/admin/t/*/players', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ players: [] }) }),
  );
  await page.route('**/api/admin/t/*/divisions**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^\/api\/admin\/t\/[^/]+\//, '/api/admin/');
    const json = (status: number, payload: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(payload) });

    if (req.method() === 'GET' && path === '/api/admin/divisions') {
      return json(200, fake.state.divisions.map((d) => ({ ...d, groupSize: 4, groupCount: null, qualifiersCount: 2, bracketMode: 'byes', tieDecider: 'head_to_head', bestOfOverrides: {}, startTime: null })));
    }

    if (req.method() === 'PATCH' && path.startsWith('/api/admin/divisions/')) {
      const id = path.split('/').pop()!;
      const requestId = req.headers()['x-request-id'] ?? '';
      const change = req.postDataJSON() as Change;
      fake.arrivals.push({ requestId, change });
      const replay = fake.replies.get(requestId);
      if (replay) return json(replay.status, replay.body);

      const mode = fake.next;
      fake.next = null;
      if (mode === 'abortBefore') return route.abort();

      const reply = (status: number, body: unknown) => {
        fake.replies.set(requestId, { status, body });
        return json(status, body);
      };
      const found = fake.state.divisions.find((d) => d.id === id);
      if (!found) return reply(404, { code: 'NOT_FOUND' });
      if (mode === 'closeFirst') found.stage = 'group_stage';
      // The server refuses a division that has left pool (DIV-003 AC1) before it looks at the ages.
      if (found.stage !== 'pool') return reply(409, { code: 'MATCH_LOCKED' });
      const nextMin = change.minAge ?? found.minAge;
      const nextMax = change.maxAge ?? found.maxAge;
      if (nextMin > nextMax) return reply(400, { code: 'VALIDATION_ERROR', field: change.minAge !== undefined ? 'minAge' : 'maxAge' });
      Object.assign(found, change);
      if (mode === 'abortAfter') {
        fake.replies.set(requestId, { status: 200, body: { ...found, bestOfOverrides: {} } });
        return route.abort();
      }
      return reply(200, { ...found, bestOfOverrides: {} });
    }
    return json(404, { code: 'NOT_FOUND' });
  });
}

/**
 * Another admin changes a division while this screen is open. The change lands in the fake. The list is then refetched
 * the way the app does it: the window regains focus once the data is stale (`staleTime` 5 s in apps/web/src/queryClient.ts).
 * The open form sees the new value without being closed (a save on another card would close it, since one action is
 * open at a time). The wait is the stale time plus a margin, not a race with the screen.
 */
async function otherAdminChanges(page: Page, fake: Fake, change: (divisions: Division[]) => void) {
  change(fake.state.divisions);
  await page.waitForTimeout(6000);
  await page.evaluate(() => {
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('visibilitychange'));
  });
}

test('DIV-001 AC2: the admin changes the upper age and the sex rule, only the changed field is sent, and the card shows the saved rule', async ({ page }) => {
  const fake = freshFake();
  await fakeAdmin(page, fake);
  await page.goto('/admin/t/t1/divisions');
  const deti = page.getByRole('region', { name: 'Deti', exact: true });
  await expect(deti.getByText('Vek 0–17 · Bez rozdielu')).toBeVisible();

  await deti.getByRole('button', { name: 'Upraviť pravidlá' }).click();
  await expect(deti.getByLabel('OD VEKU')).toBeFocused();
  await deti.getByLabel('DO VEKU').fill('15');
  await deti.getByLabel('Pohlavie').selectOption('female');
  await deti.getByRole('button', { name: 'Uložiť pravidlá' }).click();

  await expect(page.getByRole('status').filter({ hasText: 'Pravidlá kategórie boli uložené.' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Deti', exact: true }).getByText('Vek 0–15 · Ženy')).toBeVisible();
  expect(fake.arrivals.map((a) => a.change)).toEqual([{ maxAge: 15, sexRule: 'female' }]);
});

test('DIV-001 AC2: a lower age above the upper age is refused at the field and nothing is sent', async ({ page }) => {
  const fake = freshFake();
  await fakeAdmin(page, fake);
  await page.goto('/admin/t/t1/divisions');
  const deti = page.getByRole('region', { name: 'Deti', exact: true });
  await deti.getByRole('button', { name: 'Upraviť pravidlá' }).click();
  await deti.getByLabel('OD VEKU').fill('40');
  await deti.getByLabel('DO VEKU').fill('35');
  await deti.getByRole('button', { name: 'Uložiť pravidlá' }).click();

  await expect(deti.getByText('Najnižší vek nesmie byť vyšší ako najvyšší.')).toBeVisible();
  await expect(deti.getByLabel('OD VEKU')).toHaveAttribute('aria-invalid', 'true');
  await expect(deti.getByLabel('OD VEKU')).toHaveValue('40');
  expect(fake.arrivals).toEqual([]);
});

test('DIV-001 AC2: another admin moves the upper age while the form is open, the open form keeps the typed lower age and nothing sent is refused', async ({ page }) => {
  const fake = freshFake();
  await fakeAdmin(page, fake);
  await page.goto('/admin/t/t1/divisions');
  const muzi = page.getByRole('region', { name: 'Muži 18–35', exact: true });
  await muzi.getByRole('button', { name: 'Upraviť pravidlá' }).click();
  await muzi.getByLabel('OD VEKU').fill('25');

  // The other admin lowers the upper age to 20. The untouched field follows it; the typed lower age stays.
  await otherAdminChanges(page, fake, (divisions) => {
    divisions.find((d) => d.id === 'd-muzi')!.maxAge = 20;
  });
  const muziAgain = page.getByRole('region', { name: 'Muži 18–35', exact: true });
  await expect(muziAgain.getByLabel('OD VEKU')).toHaveValue('25');
  await expect(muziAgain.getByLabel('DO VEKU')).toHaveValue('20');

  // 25 to 20 is refused in the form before anything is sent (the same check as the server).
  await muziAgain.getByRole('button', { name: 'Uložiť pravidlá' }).click();
  await expect(muziAgain.getByText('Najnižší vek nesmie byť vyšší ako najvyšší.')).toBeVisible();
  expect(fake.arrivals).toEqual([]);

  // Typing a valid upper age sends both changed fields (the lower one, and the upper one that was typed).
  await muziAgain.getByLabel('DO VEKU').fill('30');
  await muziAgain.getByRole('button', { name: 'Uložiť pravidlá' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Pravidlá kategórie boli uložené.' })).toBeVisible();
  expect(fake.arrivals.map((a) => a.change)).toEqual([{ minAge: 25, maxAge: 30 }]);
  await expect(page.getByRole('region', { name: 'Muži 18–35', exact: true }).getByText('Vek 25–30 · Muži')).toBeVisible();
});

test('DIV-001 AC2: a lost answer that the server did not store is retried with the same request id and stored once', async ({ page }) => {
  const fake = freshFake();
  await fakeAdmin(page, fake);
  await page.goto('/admin/t/t1/divisions');
  const deti = page.getByRole('region', { name: 'Deti', exact: true });
  await deti.getByRole('button', { name: 'Upraviť pravidlá' }).click();
  await deti.getByLabel('DO VEKU').fill('15');
  fake.next = 'abortBefore';
  await deti.getByRole('button', { name: 'Uložiť pravidlá' }).click();

  await expect(page.getByRole('alert').filter({ hasText: 'Nie je spojenie so serverom.' })).toBeVisible();
  // The form stays open with what was typed; nothing was stored, so the list still shows 17.
  await expect(deti.getByLabel('DO VEKU')).toHaveValue('15');
  await deti.getByRole('button', { name: 'Uložiť pravidlá' }).click();

  await expect(page.getByRole('status').filter({ hasText: 'Pravidlá kategórie boli uložené.' })).toBeVisible();
  expect(fake.arrivals).toHaveLength(2);
  expect(fake.arrivals[0].requestId).not.toBe('');
  expect(fake.arrivals[1].requestId).toBe(fake.arrivals[0].requestId);
  expect(fake.arrivals[1].change).toEqual({ maxAge: 15 });
  expect(fake.state.divisions.find((d) => d.id === 'd-deti')!.maxAge).toBe(15);
});

test('DIV-001 AC2: a lost answer that the server did store shows the stored value and sends nothing again', async ({ page }) => {
  const fake = freshFake();
  await fakeAdmin(page, fake);
  await page.goto('/admin/t/t1/divisions');
  const deti = page.getByRole('region', { name: 'Deti', exact: true });
  await deti.getByRole('button', { name: 'Upraviť pravidlá' }).click();
  await deti.getByLabel('DO VEKU').fill('15');
  fake.next = 'abortAfter';
  await deti.getByRole('button', { name: 'Uložiť pravidlá' }).click();

  await expect(page.getByRole('alert').filter({ hasText: 'Nie je spojenie so serverom.' })).toBeVisible();
  // The reload shows the stored 15 as the server has it; the typed 15 is the same value, so saving says there is nothing to change.
  await expect(deti.getByLabel('DO VEKU')).toHaveValue('15');
  await deti.getByRole('button', { name: 'Uložiť pravidlá' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Pravidlá sa nezmenili.' })).toBeVisible();
  expect(fake.arrivals).toHaveLength(1);
});

test('DIV-001 AC2: another admin changes the upper age, the form shows the stored value and the typed value is what is sent', async ({ page }) => {
  const fake = freshFake();
  await fakeAdmin(page, fake);
  await page.goto('/admin/t/t1/divisions');
  const deti = page.getByRole('region', { name: 'Deti', exact: true });
  await deti.getByRole('button', { name: 'Upraviť pravidlá' }).click();

  await otherAdminChanges(page, fake, (divisions) => {
    divisions.find((d) => d.id === 'd-deti')!.maxAge = 40;
  });
  const detiAgain = page.getByRole('region', { name: 'Deti', exact: true });
  await expect(detiAgain.getByLabel('DO VEKU')).toHaveValue('40');
  // Nothing typed: nothing differs from what is stored, so nothing is sent.
  await detiAgain.getByRole('button', { name: 'Uložiť pravidlá' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Pravidlá sa nezmenili.' })).toBeVisible();
  expect(fake.arrivals).toEqual([]);
});

test('DIV-001 AC2: a refetch keeps the typed age and lets the untouched sex rule follow the stored value', async ({ page }) => {
  const fake = freshFake();
  await fakeAdmin(page, fake);
  await page.goto('/admin/t/t1/divisions');
  const deti = page.getByRole('region', { name: 'Deti', exact: true });
  await deti.getByRole('button', { name: 'Upraviť pravidlá' }).click();
  await deti.getByLabel('OD VEKU').fill('5');

  await otherAdminChanges(page, fake, (divisions) => {
    divisions.find((d) => d.id === 'd-deti')!.sexRule = 'female';
  });
  const detiAgain = page.getByRole('region', { name: 'Deti', exact: true });
  await expect(detiAgain.getByLabel('OD VEKU')).toHaveValue('5');
  await expect(detiAgain.getByLabel('Pohlavie')).toHaveValue('female');
  await detiAgain.getByRole('button', { name: 'Uložiť pravidlá' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Pravidlá kategórie boli uložené.' })).toBeVisible();
  expect(fake.arrivals.map((a) => a.change)).toEqual([{ minAge: 5 }]);
});

test('DIV-001 AC2: a refused age (the server knows a newer upper age) keeps the typed lower age and shows the stored upper age', async ({ page }) => {
  const fake = freshFake();
  await fakeAdmin(page, fake);
  await page.goto('/admin/t/t1/divisions');
  const muzi = page.getByRole('region', { name: 'Muži 18–35', exact: true });
  await muzi.getByRole('button', { name: 'Upraviť pravidlá' }).click();
  await muzi.getByLabel('OD VEKU').fill('25');
  // The other admin changes the upper age without a reload of this form: the client still checks 25 against 35.
  fake.state.divisions.find((d) => d.id === 'd-muzi')!.maxAge = 20;
  await muzi.getByRole('button', { name: 'Uložiť pravidlá' }).click();

  await expect(page.getByRole('alert').filter({ hasText: 'Najnižší vek nesmie byť vyšší ako najvyšší. Zoznam sa obnovil, skontrolujte vek.' })).toBeVisible();
  const muziAgain = page.getByRole('region', { name: 'Muži 18–35', exact: true });
  await expect(muziAgain.getByLabel('OD VEKU')).toHaveValue('25');
  await expect(muziAgain.getByLabel('DO VEKU')).toHaveValue('20');
  expect(fake.arrivals).toHaveLength(1);
});

test('DIV-001 AC2: a division with no upper limit reads "a viac" and the open end can be closed with a typed age', async ({ page }) => {
  const fake = freshFake();
  await fakeAdmin(page, fake);
  await page.goto('/admin/t/t1/divisions');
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
  expect(fake.arrivals.map((a) => a.change)).toEqual([{ maxAge: 70 }]);
});

test('DIV-001 AC2: ticking the open-end box on sends the open end (120) and the caption reads "a viac"', async ({ page }) => {
  const fake = freshFake();
  await fakeAdmin(page, fake);
  await page.goto('/admin/t/t1/divisions');
  const deti = page.getByRole('region', { name: 'Deti', exact: true });
  await deti.getByRole('button', { name: 'Upraviť pravidlá' }).click();
  await deti.getByRole('checkbox', { name: 'Bez hornej hranice' }).check();
  await expect(deti.getByLabel('DO VEKU')).toHaveCount(0);
  await deti.getByRole('button', { name: 'Uložiť pravidlá' }).click();

  await expect(page.getByRole('region', { name: 'Deti', exact: true }).getByText('Vek 0 a viac · Bez rozdielu')).toBeVisible();
  expect(fake.arrivals.map((a) => a.change)).toEqual([{ maxAge: 120 }]);
});

test('DIV-001 AC2: saving without a change sends nothing and says so', async ({ page }) => {
  const fake = freshFake();
  await fakeAdmin(page, fake);
  await page.goto('/admin/t/t1/divisions');
  const deti = page.getByRole('region', { name: 'Deti', exact: true });
  await deti.getByRole('button', { name: 'Upraviť pravidlá' }).click();
  await deti.getByRole('button', { name: 'Uložiť pravidlá' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Pravidlá sa nezmenili.' })).toBeVisible();
  expect(fake.arrivals).toEqual([]);
});

test('DIV-001 AC2: focus returns to the opener after a save and after a cancel', async ({ page }) => {
  const fake = freshFake();
  await fakeAdmin(page, fake);
  await page.goto('/admin/t/t1/divisions');
  const deti = page.getByRole('region', { name: 'Deti', exact: true });
  await deti.getByRole('button', { name: 'Upraviť pravidlá' }).click();
  await deti.getByRole('button', { name: 'Zrušiť', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Deti', exact: true }).getByRole('button', { name: 'Upraviť pravidlá' })).toBeFocused();

  await page.getByRole('region', { name: 'Deti', exact: true }).getByRole('button', { name: 'Upraviť pravidlá' }).click();
  await page.getByRole('region', { name: 'Deti', exact: true }).getByLabel('DO VEKU').fill('15');
  await page.getByRole('region', { name: 'Deti', exact: true }).getByRole('button', { name: 'Uložiť pravidlá' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Pravidlá kategórie boli uložené.' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Deti', exact: true }).getByRole('button', { name: 'Upraviť pravidlá' })).toBeFocused();
});

test('DIV-001 AC2: when the server closes the division while the form is open, the form closes and focus goes back to the card', async ({ page }) => {
  const fake = freshFake();
  await fakeAdmin(page, fake);
  await page.goto('/admin/t/t1/divisions');
  const deti = page.getByRole('region', { name: 'Deti', exact: true });
  await deti.getByRole('button', { name: 'Upraviť pravidlá' }).click();
  await deti.getByLabel('DO VEKU').fill('15');
  fake.next = 'closeFirst';
  await deti.getByRole('button', { name: 'Uložiť pravidlá' }).click();

  await expect(page.getByRole('alert').filter({ hasText: 'Kategória sa medzitým uzavrela: skupiny sú zamknuté alebo kategória už začala. Pravidlá sa už nedajú upraviť.' })).toBeVisible();
  // The window is closed; the card's rules button now opens the one-group playoff alone (DIV-005 item 5).
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Deti', exact: true }).getByRole('button', { name: 'Upraviť pravidlá' })).toBeFocused();
  expect(fake.state.divisions.find((d) => d.id === 'd-deti')!.maxAge).toBe(17);
});

/** DIV-005 item 5: after the start the rules window opens, with the age and sex rule shown but not editable. */
async function expectRuleClosed(card: Locator) {
  await card.getByRole('button', { name: 'Upraviť pravidlá' }).click();
  await expect(card.getByText('Kategória už začala. Zmeniť možno len play-off pri jednej skupine.')).toBeVisible();
  for (const label of ['OD VEKU', 'Pohlavie']) await expect(card.getByLabel(label)).toBeDisabled();
}

test('DIV-001 AC2: a division that has started offers no rule edit and says it has started', async ({ page }) => {
  await fakeAdmin(page, freshFake());
  await page.goto('/admin/t/t1/divisions');
  const started = page.getByRole('region', { name: 'Začiatočníci', exact: true });
  await expect(started.getByText('Kategória už začala. Vek, pohlavie a formát zápasov sa už nedajú zmeniť')).toBeVisible();
  await expectRuleClosed(started);
});

test('DIV-001 AC2: a division whose groups are locked offers no rule edit', async ({ page }) => {
  await fakeAdmin(page, freshFake());
  await page.goto('/admin/t/t1/divisions');
  const zeny = page.getByRole('region', { name: 'Ženy', exact: true });
  await expect(zeny.getByText('Skupiny sú zamknuté. Kategóriu už nie je možné premenovať, rozdeliť ani zlúčiť.')).toBeVisible();
  await expectRuleClosed(zeny);
});

test('DIV-001 AC2: the rule edit controls are at least 44 px and the screen does not scroll sideways', async ({ page }) => {
  await fakeAdmin(page, freshFake());
  await page.goto('/admin/t/t1/divisions');
  const deti = page.getByRole('region', { name: 'Deti', exact: true });
  await deti.getByRole('button', { name: 'Upraviť pravidlá' }).click();
  const controls = [
    deti.getByLabel('OD VEKU'),
    deti.getByLabel('DO VEKU'),
    // The checkbox row is the touch target (its box is 22 px; the row around it is 44 px).
    deti.locator('label.admin-rule-check'),
    deti.getByLabel('Pohlavie'),
    deti.getByRole('button', { name: 'Uložiť pravidlá' }),
    deti.getByRole('button', { name: 'Zrušiť', exact: true }),
  ];
  for (const control of controls) {
    const box = await control.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
