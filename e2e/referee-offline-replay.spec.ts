import { expect, test, type Page, type Route } from '@playwright/test';
import { tapBodySchema } from '../apps/server/src/modules/scoring/tap';

// #421: the browser's real offline mode (context.setOffline) on a referee phone. Three taps made offline show the
// "not synced" badge and count on the phone only; when the network is back they are replayed once each, in order,
// with the request ids first used, the server applies exactly three points, and the badge clears (SCO-013 AC1, AC2).
// Phone project only (390x844, WebKit). The server is a fake at the real paths (signin, list, start, tap); the fake
// checks the tap body with the server's own zod schema and the seq as the server does. The real-server path is
// covered by Vitest (scoring-real-server.test.tsx); the Playwright config starts only the web dev server.

const NAME_A = 'Jozef Horváth';
const NAME_B = 'Mária Kováčová';
const REFEREE = 'Dušan Hudák';
// A synthetic PIN for the fake only.
const PIN = '4711';
const BADGE = 'Offline · bez synchronizácie';
const TAP_PATH = /^\/api\/referee\/t\/e2e\/matches\/[^/]+\/tap$/;

type Player = 'A' | 'B';

/** One tap the server applied: its request id, sequence number and the player who scored. */
interface Applied {
  requestId: string;
  seq: number;
  player: Player;
}

interface FakeServer {
  signedIn: boolean;
  started: boolean;
  version: number;
  points: [number, number];
  lastSeq: number;
  /** The stored answer of every applied request, by request id: a repeated id gets the same answer. */
  answers: Map<string, unknown>;
  /** Taps the server applied, in the order it applied them. */
  applied: Applied[];
  /** Requests the server refused (a bad body, a missing id or an out-of-order seq). */
  refused: number;
  /**
   * While true the connection is down: the fake drops each tap request, so the phone gets no answer. The test sets it
   * together with context.setOffline, because Playwright's page.route still fulfils requests when the context is offline.
   */
  offline: boolean;
  /** Tap requests that arrived while the connection was down (they are dropped, not applied). */
  droppedOffline: number;
}

function newServer(): FakeServer {
  return { signedIn: false, started: false, version: 3, points: [0, 0], lastSeq: 0, answers: new Map(), applied: [], refused: 0, offline: false, droppedOffline: 0 };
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

async function stubMatch(page: Page): Promise<FakeServer> {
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
    const requestId = route.request().headers()['x-request-id'] ?? null;
    const raw = (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
    if (name === 'start') {
      s.started = true;
      s.version += 1;
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
      return;
    }
    if (s.offline) {
      s.droppedOffline += 1;
      await route.abort('internetdisconnected');
      return;
    }
    const parsed = tapBodySchema.safeParse(raw);
    const seq = typeof raw.seq === 'number' ? raw.seq : 0;
    const player: Player = raw.player === 'B' ? 'B' : 'A';
    if (!parsed.success || requestId === null) {
      s.refused += 1;
      await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: 'VALIDATION_ERROR' }) });
      return;
    }
    let answer = s.answers.get(requestId);
    if (answer === undefined) {
      if (seq !== s.lastSeq + 1) {
        s.refused += 1;
        await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ code: 'CONFLICT', match: null }) });
        return;
      }
      s.lastSeq = seq;
      s.points[player === 'A' ? 0 : 1] += 1;
      s.applied.push({ requestId, seq, player });
      answer = {
        tap: { seq, version: s.version, currentSet: 1, points: [...s.points], sets: [0, 0], server: 'A', setFinished: false, matchWon: false },
      };
      s.answers.set(requestId, answer);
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
  await sheet.getByRole('button', { name: NAME_A }).click();
  await sheet.getByRole('button', { name: 'Začať zápas' }).click();
  await expect(page).toHaveURL(/\/referee\/match\/m1$/);
  await expect(panelA(page)).toBeVisible();
}

/**
 * Record the request id of every tap the phone sends, in order of first use, including the ones the network drops
 * (a failed request still fires the page's request event). Each id is kept once; a retry reuses it.
 */
function recordFirstUsedTapIds(page: Page): string[] {
  const ids: string[] = [];
  page.on('request', (request) => {
    if (request.method() !== 'POST' || !TAP_PATH.test(new URL(request.url()).pathname)) return;
    const id = request.headers()['x-request-id'];
    if (id && !ids.includes(id)) ids.push(id);
  });
  return ids;
}

/** Take the connection down in the browser and at the fake, the same switch both ways. */
async function goOffline(page: Page, s: FakeServer) {
  s.offline = true;
  await page.context().setOffline(true);
}

/** Bring the connection back in the browser and at the fake. */
async function goOnline(page: Page, s: FakeServer) {
  s.offline = false;
  await page.context().setOffline(false);
}

/** Three taps while the browser is offline: A, B, A. The phone shows 2:1 and the badge; the server has not counted them. */
async function tapThreeOffline(page: Page, s: FakeServer) {
  await goOffline(page, s);
  await panelA(page).click();
  await panelB(page).click();
  await panelA(page).click();
  await expect(panelA(page)).toHaveAccessibleName(/body 2/);
  await expect(panelB(page)).toHaveAccessibleName(/body 1/);
  await expect(badge(page)).toBeVisible();
}

test.describe('a referee phone that goes offline (#421)', () => {
  test('SCO-013 AC1: with the browser offline, three taps update the phone and show the not-synced badge; the server has not counted them', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-webkit', 'phone size only');
    const s = await stubMatch(page);
    await signInAndStart(page);
    await tapThreeOffline(page, s);
    await expect(page.getByText('Čaká na potvrdenie servera: 3 body.')).toBeVisible();
    // The server's score is its applied state: nothing was applied while the browser was offline.
    expect(s.points).toEqual([0, 0]);
    expect(s.applied).toEqual([]);
    expect(s.lastSeq).toBe(0);
    // The phone sends taps one at a time, so while offline it tries the first tap (dropped, not applied); the others wait in the queue.
    expect(s.droppedOffline).toBeGreaterThanOrEqual(1);
  });

  test('SCO-013 AC2: after the network is back the three taps are replayed once each, in order, and the badge clears', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-webkit', 'phone size only');
    const firstUsed = recordFirstUsedTapIds(page);
    const s = await stubMatch(page);
    await signInAndStart(page);
    await tapThreeOffline(page, s);
    await goOnline(page, s);
    await expect.poll(() => s.points).toEqual([2, 1]);
    await expect(badge(page)).toHaveCount(0);
    await expect(panelA(page)).toHaveAccessibleName(/body 2/);
    await expect(panelB(page)).toHaveAccessibleName(/body 1/);
    // The three ids the phone first used, in order of first use (a retry reuses its id).
    expect(firstUsed).toHaveLength(3);
    // Exactly three points, in order: seq 1 (A), seq 2 (B), seq 3 (A), each applied once with the id first used.
    expect(s.applied).toEqual([
      { requestId: firstUsed[0], seq: 1, player: 'A' },
      { requestId: firstUsed[1], seq: 2, player: 'B' },
      { requestId: firstUsed[2], seq: 3, player: 'A' },
    ]);
    expect(s.lastSeq).toBe(3);
    expect(s.refused).toBe(0);
  });
});
