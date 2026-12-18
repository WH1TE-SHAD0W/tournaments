import { expect, test, type Page } from '@playwright/test';

// SCO-013 AC4 and LIV-005 AC3 on a phone: a referee device that reloads during a match rebuilds the scoring screen from
// the live state the list shows (the score, and the timeout that runs). Phone project only (390x844, WebKit). The server
// is a fake at the real paths (signin, list, tap); the real server is covered by Vitest (scoring-resume.test.tsx and the
// referee-list-timeout server test).

const NAME_A = 'Jozef Horváth';
const NAME_B = 'Mária Kováčová';
const REFEREE = 'Dušan Hudák';
// A synthetic PIN for the fake only.
const PIN = '4711';

interface FakeState {
  /** The live row the list shows: the points of the current set, the last tap sequence number and a running timeout's end. */
  points: [number, number];
  lastSeq: number;
  timeoutEnd: string | null;
  /** The sequence numbers the tap route received, in order. */
  tapSeqs: number[];
}

async function stub(page: Page, state: FakeState): Promise<void> {
  let signedIn = false;
  await page.route((url) => url.pathname === '/api/referee/t/e2e/signin', async (route) => {
    const body = route.request().postDataJSON() as { pin?: string };
    if (body.pin === PIN) {
      signedIn = true;
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
      return;
    }
    await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'UNAUTHORIZED' }) });
  });
  await page.route((url) => url.pathname === '/api/referee/t/e2e/matches', async (route) => {
    if (!signedIn) {
      await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'UNAUTHORIZED' }) });
      return;
    }
    const match = {
      id: 'm1',
      version: 3,
      status: 'in_play',
      stage: 'group',
      round: 1,
      queuePosition: 0,
      divisionName: 'Muži 18-35',
      groupName: 'Skupina A',
      playerA: { id: 'a', name: NAME_A },
      playerB: { id: 'b', name: NAME_B },
      refereeName: REFEREE,
      lock: 'own',
      calledAt: null,
      noShowAt: null,
      bestOf: 3,
      score: {
        currentSet: 1,
        pointsA: state.points[0],
        pointsB: state.points[1],
        setsA: 0,
        setsB: 0,
        lastTapSeq: state.lastSeq,
        timeoutEnd: state.timeoutEnd,
        firstServer: 'A',
        setStartedAt: null,
        matchStartedAt: null,
        games: [],
      },
    };
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ tables: [{ id: 't1', label: '1', status: 'in_play', matches: [match] }], rest: [], completed: [], serverTime: new Date().toISOString() }),
    });
  });
  await page.route((url) => /^\/api\/referee\/t\/e2e\/matches\/[^/]+\/tap$/.test(url.pathname), async (route) => {
    const raw = (route.request().postDataJSON() ?? {}) as { seq?: number; player?: 'A' | 'B' };
    const seq = typeof raw.seq === 'number' ? raw.seq : 0;
    state.tapSeqs.push(seq);
    state.lastSeq = seq;
    state.points[raw.player === 'B' ? 1 : 0] += 1;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ tap: { seq, version: 3, currentSet: 1, points: [...state.points], sets: [0, 0], server: 'A', setFinished: false, matchWon: false } }),
    });
  });
}

async function signIn(page: Page): Promise<void> {
  await page.goto('/t/e2e/referee');
  await expect(page).toHaveURL(/\/referee\/pin$/);
  await page.getByLabel('SPOLOČNÝ PIN', { exact: true }).fill(PIN);
  await page.getByRole('button', { name: 'Pokračovať k stolom' }).click();
  await expect(page).toHaveURL(/\/referee\/?$/);
}

test.describe('a referee phone that reloads during a match', () => {
  test('SCO-013 AC4: after a reload the scoring screen shows the live score and the next tap follows the last sequence number', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-webkit', 'phone size only');
    const state: FakeState = { points: [7, 5], lastSeq: 12, timeoutEnd: null, tapSeqs: [] };
    await stub(page, state);
    await signIn(page);
    await page.goto('/t/e2e/referee/match/m1');
    await expect(page.getByRole('button', { name: new RegExp(`${NAME_A}, sety`) })).toHaveAccessibleName(/body 7/);
    await page.getByRole('button', { name: new RegExp(`${NAME_A}, sety`) }).click();
    await expect.poll(() => state.tapSeqs).toEqual([13]);
    await expect(page.getByRole('button', { name: new RegExp(`${NAME_A}, sety`) })).toHaveAccessibleName(/body 8/);
  });

  test('SCO-013 AC4: a reload during a timeout shows the countdown from the timeout end the live state carries', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-webkit', 'phone size only');
    const state: FakeState = { points: [3, 2], lastSeq: 5, timeoutEnd: new Date(Date.now() + 60_000).toISOString(), tapSeqs: [] };
    await stub(page, state);
    await signIn(page);
    await page.goto('/t/e2e/referee/match/m1');
    await expect(page.getByRole('dialog', { name: 'Oddychový čas' })).toBeVisible();
    await expect(page.getByTestId('timeout-clock')).toBeVisible();
  });
});
