import { expect, test, type Page, type Route } from '@playwright/test';
import { tapBodySchema } from '../apps/server/src/modules/scoring/tap';

// SCO-013 AC1, AC2 and LIV-003 AC2, AC3 on a phone: taps made while the connection is down show the "not synced" badge
// and count on the phone only; a reload keeps them; when the connection is back they are replayed in order with the
// same request ids and sequence numbers, and the badge clears. Phone project only (390x844, WebKit). The server is a
// fake at the real paths (signin, list, start, tap); a down connection is an aborted tap request. The real server is
// covered by Vitest (scoring-real-server.test.tsx).

const NAME_A = 'Jozef Horváth';
const NAME_B = 'Mária Kováčová';
const REFEREE = 'Dušan Hudák';
// A synthetic PIN for the fake only.
const PIN = '4711';
const BADGE = 'Offline · bez synchronizácie';

type Player = 'A' | 'B';

/** One tap the phone sent: the request id and the sequence number it carried; `reached` is false when the network dropped it. */
interface Attempt {
  requestId: string | null;
  seq: number;
  player: Player;
  reached: boolean;
}

interface FakeServer {
  started: boolean;
  signedIn: boolean;
  /** While true, tap requests never reach the server (the connection is down). */
  offline: boolean;
  version: number;
  points: [number, number];
  lastSeq: number;
  /** The stored answer of every applied request, by request id: a repeated id gets the same answer. */
  answers: Map<string, unknown>;
  attempts: Attempt[];
}

function newServer(): FakeServer {
  return { started: false, signedIn: false, offline: false, version: 3, points: [0, 0], lastSeq: 0, answers: new Map(), attempts: [] };
}

function matchOf(s: FakeServer) {
  return {
    id: 'm1',
    version: s.version,
    status: s.started ? 'in_play' : 'called',
    stage: 'group',
    round: 1,
    queuePosition: 0,
    divisionName: 'Muži 18-35',
    groupName: 'Skupina A',
    playerA: { id: 'a', name: NAME_A },
    playerB: { id: 'b', name: NAME_B },
    refereeName: s.started ? REFEREE : null,
    lock: s.started ? 'own' : 'none',
    calledAt: null,
    noShowAt: null,
    bestOf: 3,
    score: s.started
      ? { currentSet: 1, pointsA: s.points[0], pointsB: s.points[1], setsA: 0, setsB: 0, lastTapSeq: s.lastSeq, firstServer: 'A', setStartedAt: null, matchStartedAt: null, games: [] }
      : null,
  };
}

async function stubMatch(page: Page, order: string[] = []): Promise<FakeServer> {
  const s = newServer();
  await page.route((url) => url.pathname === '/api/referee/t/e2e/signin', async (route) => {
    const body = route.request().postDataJSON() as { pin?: string };
    if (body.pin === PIN) {
      s.signedIn = true;
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
      return;
    }
    await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'UNAUTHORIZED' }) });
  });
  await page.route((url) => url.pathname === '/api/referee/t/e2e/matches', async (route) => {
    if (!s.signedIn) {
      await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'UNAUTHORIZED' }) });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        tables: [{ id: 't1', label: '1', status: s.started ? 'in_play' : 'free', matches: [matchOf(s)] }],
        rest: [],
        serverTime: new Date().toISOString(),
      }),
    });
  });
  await page.route((url) => /^\/api\/referee\/t\/e2e\/matches\/[^/]+\/(start|tap)$/.test(url.pathname), async (route: Route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop() ?? '';
    const requestId = await route.request().headerValue('x-request-id');
    const raw = (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
    if (name === 'start') {
      s.started = true;
      s.version += 1;
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
      return;
    }
    const parsed = tapBodySchema.safeParse(raw);
    const seq = typeof raw.seq === 'number' ? raw.seq : 0;
    const player: Player = raw.player === 'B' ? 'B' : 'A';
    s.attempts.push({ requestId, seq, player, reached: !s.offline });
    if (!s.offline) order.push('tap');
    // The connection is down: the phone gets no answer at all, as after a lost network.
    if (s.offline) {
      await route.abort('failed');
      return;
    }
    if (!parsed.success || requestId === null) {
      await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: 'VALIDATION_ERROR' }) });
      return;
    }
    let answer = s.answers.get(requestId ?? '');
    if (answer === undefined) {
      if (seq !== s.lastSeq + 1) {
        await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ code: 'CONFLICT', match: null }) });
        return;
      }
      s.lastSeq = seq;
      s.points[player === 'A' ? 0 : 1] += 1;
      answer = {
        tap: { seq, version: s.version, currentSet: 1, points: [...s.points], sets: [0, 0], server: 'A', setFinished: false, matchWon: false },
      };
      if (requestId !== null) s.answers.set(requestId, answer);
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer) });
  });
  return s;
}

const panelA = (page: Page) => page.getByRole('button', { name: new RegExp(`${NAME_A}, sety`) });
const panelB = (page: Page) => page.getByRole('button', { name: new RegExp(`${NAME_B}, sety`) });
const badge = (page: Page) => page.getByText(BADGE, { exact: true });

/** Sign in with the PIN, start the called match with the referee's name and Jozef Horváth serving first. */
async function signInAndStart(page: Page) {
  await page.goto('/t/e2e/referee');
  await expect(page).toHaveURL(/\/referee\/pin$/);
  await page.getByLabel('SPOLOČNÝ PIN', { exact: true }).fill(PIN);
  await page.getByRole('button', { name: 'Pokračovať k stolom' }).click();
  await expect(page).toHaveURL(/\/referee\/?$/);
  await page.getByRole('button', { name: new RegExp(NAME_A) }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('MENO ROZHODCU').fill(REFEREE);
  await sheet.getByRole('radio', { name: NAME_A }).click();
  await sheet.getByRole('button', { name: 'Začať zápas' }).click();
  await expect(page).toHaveURL(/\/referee\/match\/m1$/);
  await expect(panelA(page)).toBeVisible();
}

test.describe('a referee phone with a bad connection', () => {
  test('SCO-013 AC1: taps while the tap route fails update the panels and show the not-synced badge; the server has not counted them', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-webkit', 'phone size only');
    const s = await stubMatch(page);
    await signInAndStart(page);
    s.offline = true;
    await panelA(page).click();
    await panelA(page).click();
    await expect(panelA(page)).toHaveAccessibleName(/body 2/);
    await expect(badge(page)).toBeVisible();
    await expect(page.getByText('Čaká na potvrdenie servera: 2 body.')).toBeVisible();
    // The server counted nothing: the confirmed score is still 0:0 on the server.
    expect(s.points).toEqual([0, 0]);
    expect(s.attempts.length).toBeGreaterThanOrEqual(1);
    expect(s.attempts.every((a) => !a.reached)).toBe(true);
  });

  test('SCO-013 AC1, LIV-003 AC2: a reload keeps the waiting taps and the badge', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-webkit', 'phone size only');
    const s = await stubMatch(page);
    await signInAndStart(page);
    s.offline = true;
    await panelB(page).click();
    await expect(badge(page)).toBeVisible();
    await page.reload();
    await expect(panelB(page)).toHaveAccessibleName(/body 1/);
    await expect(badge(page)).toBeVisible();
    expect(s.points).toEqual([0, 0]);
  });

  test('LIV-003 AC2, AC3, SCO-013 AC2: when the connection is back the taps are replayed in order with the same request ids and seq, and the badge clears', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-webkit', 'phone size only');
    const s = await stubMatch(page);
    await signInAndStart(page);
    s.offline = true;
    await panelA(page).click();
    await panelB(page).click();
    await expect(badge(page)).toBeVisible();
    // Let the first tap fail at least once more (its retries carry the same id), then bring the connection back.
    await expect.poll(() => s.attempts.filter((a) => a.seq === 1).length).toBeGreaterThanOrEqual(2);
    s.offline = false;
    await expect.poll(() => s.points).toEqual([1, 1]);
    await expect(badge(page)).toHaveCount(0);
    await expect(panelB(page)).toHaveAccessibleName(/body 1/);

    // The taps were sent one at a time, in order: seq 1 (player A) and then seq 2 (player B), each with its own id.
    const first = s.attempts.filter((a) => a.seq === 1);
    const second = s.attempts.filter((a) => a.seq === 2);
    expect(first.every((a) => a.player === 'A' && a.requestId === first[0].requestId)).toBe(true);
    expect(second.length).toBeGreaterThanOrEqual(1);
    expect(second.every((a) => a.player === 'B' && a.requestId === second[0].requestId)).toBe(true);
    expect(second[0].requestId).not.toBe(first[0].requestId);
    // The first attempt that reached the server was seq 1, before any seq 2.
    const reached = s.attempts.filter((a) => a.reached);
    expect(reached.map((a) => a.seq)).toEqual([1, 2]);
    expect(s.lastSeq).toBe(2);
  });

  // SCO-013 items 5 to 7 (#1443): the header's sign-out sends what waits first, or discards it with one warning.
  const WARNING = 'Niektoré akcie sa nepodarilo odoslať, preto boli zahodené. Skontroluj skóre zápasu.';
  async function stubSignOut(page: Page, s: FakeServer, order: string[]) {
    await page.route((url) => url.pathname === '/api/referee/t/e2e/signout', async (route) => {
      order.push('signout');
      s.signedIn = false;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true }) });
    });
  }
  async function signOutFromHeader(page: Page) {
    await page.locator('header summary[aria-label="Menu"]').click();
    await page.locator('header').getByRole('button', { name: 'Odhlásiť sa (rozhodca)', exact: true }).click();
  }

  test('SCO-013 AC5, SCO-001 AC8: a sign-out with a tap waiting sends it first, with its request id, then signs out; no warning', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-webkit', 'phone size only');
    const order: string[] = [];
    const s = await stubMatch(page, order);
    await stubSignOut(page, s, order);
    await signInAndStart(page);
    s.offline = true;
    await panelA(page).click();
    await expect(badge(page)).toBeVisible();
    const firstId = s.attempts[0]!.requestId;
    s.offline = false;
    await signOutFromHeader(page);
    await expect(page).toHaveURL(/\/referee\/pin$/, { timeout: 15_000 });
    expect(s.points).toEqual([1, 0]);
    expect(s.attempts.filter((a) => a.reached).map((a) => a.requestId)).toEqual([firstId]);
    // the tap went out once the connection was back, and before the sign-out
    expect(order).toEqual(['tap', 'signout']);
    await expect(page.getByText(WARNING)).toHaveCount(0);
  });

  test('SCO-013 AC5, AC7: a tap that cannot be sent within 10 s is discarded after the sign-out; the PIN screen warns once and a new sign-in sends nothing old', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-webkit', 'phone size only');
    // the sign-out waits its full 10 seconds here
    test.setTimeout(60_000);
    const s = await stubMatch(page);
    await stubSignOut(page, s, []);
    await signInAndStart(page);
    s.offline = true;
    await panelB(page).click();
    await expect(badge(page)).toBeVisible();
    await signOutFromHeader(page);
    await expect(page).toHaveURL(/\/referee\/pin$/, { timeout: 20_000 });
    await expect(page.getByRole('alert').filter({ hasText: WARNING })).toBeVisible();
    expect(s.points).toEqual([0, 0]);
    // the next sign-in, now online, sends nothing from the ended session
    s.offline = false;
    const before = s.attempts.length;
    await page.getByLabel('SPOLOČNÝ PIN', { exact: true }).fill(PIN);
    await page.getByRole('button', { name: 'Pokračovať k stolom' }).click();
    await expect(page).toHaveURL(/\/referee\/?$/);
    await page.goto('/t/e2e/referee/match/m1');
    await expect(panelB(page)).toHaveAccessibleName(/body 0/);
    await expect(badge(page)).toHaveCount(0);
    expect(s.attempts.length).toBe(before);
    expect(s.points).toEqual([0, 0]);
  });
});

