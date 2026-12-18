import { expect, test, type Page } from '@playwright/test';

// SCO-012 items 1 and 2 on a phone: the referee corrects the score of a set of a completed match from the list. Phone
// project only (390x844, WebKit). The server is a fake at the real paths (signin, list, correct); the real server is
// covered by Vitest (correct.test.ts, correct-list.test.ts).

const NAME_A = 'Jozef Horváth';
const NAME_B = 'Mária Kováčová';
// A synthetic PIN for the fake only.
const PIN = '4711';

interface FakeState {
  /** The correction answers to send: `ok` saves; `stale` refuses with 409 STALE_VERSION. */
  mode: 'ok' | 'stale';
  corrections: { sets: { pointsA: number; pointsB: number }[]; reason: string }[];
}

async function stub(page: Page, state: FakeState): Promise<void> {
  let signedIn = false;
  await page.route((url) => url.pathname === '/api/referee/signin', async (route) => {
    const body = route.request().postDataJSON() as { pin?: string };
    if (body.pin === PIN) {
      signedIn = true;
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
      return;
    }
    await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'UNAUTHORIZED' }) });
  });
  await page.route((url) => url.pathname === '/api/referee/matches', async (route) => {
    if (!signedIn) {
      await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'UNAUTHORIZED' }) });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        tables: [],
        rest: [],
        completed: [
          {
            id: 'm9',
            version: 3,
            stage: 'group',
            bestOf: 3,
            playerA: { id: 'a', name: NAME_A },
            playerB: { id: 'b', name: NAME_B },
            winner: 'A',
            sets: [
              { index: 1, pointsA: 11, pointsB: 7 },
              { index: 2, pointsA: 11, pointsB: 5 },
            ],
          },
        ],
        serverTime: new Date().toISOString(),
      }),
    });
  });
  await page.route((url) => /^\/api\/referee\/matches\/[^/]+\/correct$/.test(url.pathname), async (route) => {
    const raw = (route.request().postDataJSON() ?? {}) as { sets: { pointsA: number; pointsB: number }[]; reason: string };
    if (state.mode === 'stale') {
      await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ code: 'STALE_VERSION' }) });
      return;
    }
    state.corrections.push({ sets: raw.sets, reason: raw.reason });
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ correct: { version: 4, status: 'completed', winner: 'A', sets: [2, 0], games: raw.sets.map((s, i) => ({ index: i + 1, ...s })) } }),
    });
  });
}

async function signInToList(page: Page): Promise<void> {
  await page.goto('/referee');
  await expect(page).toHaveURL(/\/referee\/pin$/);
  await page.getByLabel('SPOLOČNÝ PIN', { exact: true }).fill(PIN);
  await page.getByRole('button', { name: 'Pokračovať k stolom' }).click();
  await expect(page).toHaveURL(/\/referee\/?$/);
}

test.describe('a referee corrects a completed match', () => {
  test('SCO-012 AC1, AC2: the set is corrected with its reason and the list says it is saved', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-webkit', 'phone size only');
    const state: FakeState = { mode: 'ok', corrections: [] };
    await stub(page, state);
    await signInToList(page);
    await page.getByRole('button', { name: 'Opraviť skóre' }).click();
    const sheet = page.getByRole('dialog', { name: 'Opraviť skóre setu' });
    await sheet.getByLabel('SET', { exact: true }).selectOption('1');
    await sheet.getByLabel(/Mária Kováčová/).fill('6');
    await sheet.getByLabel('DÔVOD OPRAVY').fill('Skóre bolo zapísané na nesprávnu stranu');
    await sheet.getByLabel('MENO ROZHODCU').fill('Dušan Hudák');
    await sheet.getByRole('button', { name: 'Uložiť opravu' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Oprava je uložená' })).toBeVisible();
    expect(state.corrections).toEqual([
      {
        sets: [
          { pointsA: 11, pointsB: 7 },
          { pointsA: 11, pointsB: 6 },
        ],
        reason: 'Skóre bolo zapísané na nesprávnu stranu',
      },
    ]);
  });

  test('SCO-012 AC1: a refused correction keeps the typed score and the reason on the phone', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-webkit', 'phone size only');
    const state: FakeState = { mode: 'stale', corrections: [] };
    await stub(page, state);
    await signInToList(page);
    await page.getByRole('button', { name: 'Opraviť skóre' }).click();
    const sheet = page.getByRole('dialog', { name: 'Opraviť skóre setu' });
    await sheet.getByLabel('DÔVOD OPRAVY').fill('Oprava skóre');
    await sheet.getByLabel('MENO ROZHODCU').fill('Dušan Hudák');
    await sheet.getByRole('button', { name: 'Uložiť opravu' }).click();
    await expect(sheet.getByRole('alert').filter({ hasText: 'Zápas sa medzitým zmenil' })).toBeVisible();
    await expect(sheet.getByLabel('DÔVOD OPRAVY')).toHaveValue('Oprava skóre');
  });
});
