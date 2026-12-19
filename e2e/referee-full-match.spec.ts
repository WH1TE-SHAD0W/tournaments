import { expect, test, type Page, type Route } from '@playwright/test';
import { currentServer } from '../packages/rules/src/scoring';
import { startMatchBodySchema } from '../apps/server/src/modules/scoring/start-match';
import { tapBodySchema } from '../apps/server/src/modules/scoring/tap';
import { undoBodySchema } from '../apps/server/src/modules/scoring/undo';
import { confirmSetBodySchema } from '../apps/server/src/modules/scoring/confirm-set';
import { finishMatchBodySchema } from '../apps/server/src/modules/scoring/finish-match';

// #417: a best-of-3 match scored on a phone from sign-in to the result (SCO-005 AC1, AC2, AC4; SCO-006 AC1 to AC3;
// SCO-007 AC1 to AC3). Phone project only (390x844, WebKit). The server is a fake at the real paths (signin, list,
// start, tap, undo, confirm-set, finish). The request bodies are checked with the server's own zod schemas, the
// version is checked and raised as the server does (start, confirm-set and finish raise it; tap and undo do not), and
// a stored answer is replayed for a repeated request id. The real server is covered by Vitest.

const NAME_A = 'Jozef Horváth';
const NAME_B = 'Mária Kováčová';
const REFEREE = 'Dušan Hudák';
// A synthetic PIN for the fake only.
const PIN = '4711';

type Player = 'A' | 'B';

interface FinishedSet {
  index: number;
  pointsA: number;
  pointsB: number;
}

/** One mutation the screen sent: what it carried, the server's version when it arrived, and the answer. */
interface Mutation {
  route: string;
  requestId: string | null;
  deviceId: string | null;
  version: number | null;
  serverVersion: number;
  status: number;
}

interface FakeServer {
  signedIn: boolean;
  started: boolean;
  refereeName: string | null;
  firstServer: Player | null;
  /** The player on the referee's left in set 1 (SCO-015). */
  startLeft: Player | null;
  startedAt: string | null;
  setStartedAt: string | null;
  version: number;
  points: [number, number];
  sets: [number, number];
  currentSet: number;
  games: FinishedSet[];
  lastSeq: number;
  /** Who scored each point in the current set, in order: what an undo takes back. */
  history: Player[];
  /** The stored answer of every applied request, by request id: a repeated id gets the same answer. */
  answers: Map<string, { status: number; body: unknown }>;
  completed: boolean;
  log: Mutation[];
}

interface Body {
  version: number;
  seq?: number;
  player?: Player;
  refereeName?: string;
  firstServer?: Player;
  startLeft?: Player;
  deviceId: string;
}

type Validator = { safeParse: (value: unknown) => { success: boolean; data?: unknown } };

/** The server's own request schemas (apps/server/src/modules/scoring); a body that fails them is a 400. */
const SCHEMAS: Record<string, Validator> = {
  start: startMatchBodySchema,
  tap: tapBodySchema,
  undo: undoBodySchema,
  'confirm-set': confirmSetBodySchema,
  finish: finishMatchBodySchema,
};

const now = () => new Date().toISOString();
const finishedSet = (a: number, b: number) => (a >= 11 || b >= 11) && Math.abs(a - b) >= 2;

/** Who serves now, from the rules package (RUL-002): the same function the phone uses for the serve chip. */
function serverOf(s: FakeServer): Player {
  const first = s.firstServer ?? 'A';
  const side = currentServer({
    bestOf: 3,
    sets: [],
    player1CurrentPoints: s.points[0],
    player2CurrentPoints: s.points[1],
    firstServer: first === 'A' ? 1 : 2,
    setIndex: s.currentSet - 1,
  } as Parameters<typeof currentServer>[0]);
  return side === 1 ? 'A' : 'B';
}

function applyTap(s: FakeServer, seq: number, player: Player) {
  // A finished set takes no more points until it is confirmed (SCO-006 AC3).
  if (finishedSet(s.points[0], s.points[1])) return { status: 409, body: { code: 'INVALID_STATE', match: null } };
  if (seq !== s.lastSeq + 1) return { status: 409, body: { code: 'CONFLICT', match: null } };
  s.lastSeq = seq;
  s.points[player === 'A' ? 0 : 1] += 1;
  s.history.push(player);
  return {
    status: 200,
    body: {
      tap: { seq, version: s.version, currentSet: s.currentSet, points: [...s.points], sets: [...s.sets], server: serverOf(s), setFinished: finishedSet(s.points[0], s.points[1]), matchWon: false },
    },
  };
}

function applyUndo(s: FakeServer, seq: number) {
  if (seq !== s.lastSeq + 1) return { status: 409, body: { code: 'CONFLICT', match: null } };
  const last = s.history.pop();
  if (last === undefined) return { status: 409, body: { code: 'NOTHING_TO_UNDO', match: null } };
  s.lastSeq = seq;
  s.points[last === 'A' ? 0 : 1] -= 1;
  return {
    status: 200,
    body: { undo: { seq, version: s.version, currentSet: s.currentSet, points: [...s.points], sets: [...s.sets], server: serverOf(s), reopened: false, setFinished: false, matchWon: false } },
  };
}

/** Stores the finished set, opens the next one (or none when the match is won) and raises the version. */
function applyConfirm(s: FakeServer, seq: number) {
  if (seq !== s.lastSeq + 1) return { status: 409, body: { code: 'CONFLICT', match: null } };
  if (!finishedSet(s.points[0], s.points[1])) return { status: 409, body: { code: 'INVALID_STATE', match: null } };
  const winner = s.points[0] > s.points[1] ? 0 : 1;
  const index = s.currentSet;
  s.sets[winner] += 1;
  s.version += 1;
  s.lastSeq = seq;
  s.games.push({ index, pointsA: s.points[0], pointsB: s.points[1] });
  const stored = { index, pointsA: s.points[0], pointsB: s.points[1], startedAt: s.setStartedAt, endedAt: now() };
  if (s.sets[winner] >= 2) {
    return { status: 200, body: { confirm: { seq, version: s.version, set: stored, sets: [...s.sets], matchWon: true, next: null } } };
  }
  s.currentSet = index + 1;
  s.points = [0, 0];
  s.history = [];
  s.setStartedAt = now();
  return {
    status: 200,
    body: { confirm: { seq, version: s.version, set: stored, sets: [...s.sets], matchWon: false, next: { currentSet: s.currentSet, points: [0, 0], server: serverOf(s) } } },
  };
}

/** The result is stored: the match is completed, leaves the list, and the reply carries the real sets. */
function applyFinish(s: FakeServer, seq: number) {
  if (seq !== s.lastSeq + 1) return { status: 409, body: { code: 'CONFLICT', match: null } };
  if (s.sets[0] < 2 && s.sets[1] < 2) return { status: 409, body: { code: 'INVALID_STATE', match: null } };
  s.version += 1;
  s.lastSeq = seq;
  s.completed = true;
  const winner = s.sets[0] > s.sets[1] ? 'A' : 'B';
  return {
    status: 200,
    body: { finish: { seq, version: s.version, status: 'completed', winner, sets: [...s.sets], games: s.games.map((g) => ({ ...g })) } },
  };
}

/** Applies one validated mutation. The version was checked by the caller and is raised here where the server raises it. */
function apply(route: string, b: Body, s: FakeServer): { status: number; body: unknown } {
  switch (route) {
    case 'start':
      s.started = true;
      s.refereeName = b.refereeName ?? null;
      s.firstServer = b.firstServer ?? null;
      s.startLeft = b.startLeft ?? 'A';
      s.startedAt = now();
      s.setStartedAt = s.startedAt;
      s.version += 1;
      return { status: 200, body: {} };
    case 'tap':
      return applyTap(s, b.seq ?? 0, b.player ?? 'A');
    case 'undo':
      return applyUndo(s, b.seq ?? 0);
    case 'confirm-set':
      return applyConfirm(s, b.seq ?? 0);
    default:
      return applyFinish(s, b.seq ?? 0);
  }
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
    refereeName: s.started ? s.refereeName : null,
    lock: s.started ? 'own' : 'none',
    calledAt: null,
    noShowAt: null,
    bestOf: 3,
    score: s.started
      ? {
          currentSet: s.currentSet,
          pointsA: s.points[0],
          pointsB: s.points[1],
          setsA: s.sets[0],
          setsB: s.sets[1],
          lastTapSeq: s.lastSeq,
          firstServer: s.firstServer,
          startLeft: s.startLeft,
          setStartedAt: s.setStartedAt,
          matchStartedAt: s.startedAt,
          games: s.games.map((g) => ({ ...g })),
        }
      : null,
  };
}

async function stubMatch(page: Page): Promise<FakeServer> {
  const s: FakeServer = {
    signedIn: false,
    started: false,
    refereeName: null,
    firstServer: null,
    startLeft: null,
    startedAt: null,
    setStartedAt: null,
    version: 3,
    points: [0, 0],
    sets: [0, 0],
    currentSet: 1,
    games: [],
    lastSeq: 0,
    history: [],
    answers: new Map(),
    completed: false,
    log: [],
  };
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
    const matches = s.completed ? [] : [matchOf(s)];
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        tables: [{ id: 't1', label: '1', status: s.started && !s.completed ? 'in_play' : 'free', matches }],
        rest: [],
        serverTime: now(),
      }),
    });
  });
  await page.route((url) => /^\/api\/referee\/t\/e2e\/matches\/[^/]+\/(start|tap|undo|confirm-set|finish)$/.test(url.pathname), async (route: Route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop() ?? '';
    const requestId = await route.request().headerValue('x-request-id');
    const raw = (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
    const entry: Mutation = {
      route: name,
      requestId,
      deviceId: typeof raw.deviceId === 'string' ? raw.deviceId : null,
      version: typeof raw.version === 'number' ? raw.version : null,
      serverVersion: s.version,
      status: 0,
    };
    // No request id: no fallback, the server refuses it (PLT-001).
    if (requestId === null || requestId === '') {
      entry.status = 400;
      s.log.push(entry);
      await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: 'VALIDATION_ERROR' }) });
      return;
    }
    const parsed = SCHEMAS[name].safeParse(raw);
    if (!parsed.success) {
      entry.status = 400;
      s.log.push(entry);
      await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: 'VALIDATION_ERROR' }) });
      return;
    }
    const body = parsed.data as Body;
    let answer = s.answers.get(requestId);
    if (!answer) {
      // A replay of an applied request id gets the stored answer; anything else must carry the current version.
      answer = body.version !== s.version ? { status: 409, body: { code: 'STALE_VERSION', match: null } } : apply(name, body, s);
      if (answer.status === 200) s.answers.set(requestId, answer);
    }
    entry.status = answer.status;
    s.log.push(entry);
    await route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.body) });
  });
  return s;
}

/** Every mutation carried the current version, was answered without an error, and came from one device. */
function expectMutationsWellFormed(s: FakeServer) {
  expect(s.log.length).toBeGreaterThan(0);
  for (const m of s.log) {
    expect(m.status, `${m.route}: status`).toBeLessThan(400);
    expect(m.version, `${m.route}: carried the current version`).toBe(m.serverVersion);
    expect(m.deviceId, `${m.route}: device id`).toBeTruthy();
  }
  expect(new Set(s.log.map((m) => m.deviceId)).size, 'one device id on every call').toBe(1);
}

const panelA = (page: Page) => page.getByRole('button', { name: new RegExp(`${NAME_A}, sety`) });
const panelB = (page: Page) => page.getByRole('button', { name: new RegExp(`${NAME_B}, sety`) });
const undoButton = (page: Page) => page.getByRole('button', { name: 'Späť', exact: true });
const setConfirm = (page: Page) => page.getByRole('button', { name: 'Potvrdiť ukončenie setu', exact: true });
const setCancel = (page: Page) => page.getByRole('button', { name: 'Pokračovať v hre', exact: true });
const finishDialog = (page: Page) => page.getByRole('dialog', { name: 'Potvrdiť výsledok zápasu', exact: true });
const finishConfirm = (page: Page) => page.getByRole('button', { name: 'Potvrdiť výsledok', exact: true });
const setList = (page: Page) => finishDialog(page).locator('.ref-finish-match-sets li');

/** Sign in with the PIN, start the called match with the referee's name and Jozef Horváth serving first. */
async function signInAndStart(page: Page, opts: { swap?: boolean } = {}) {
  await page.goto('/t/e2e/referee');
  await expect(page).toHaveURL(/\/referee\/pin$/);
  await page.getByLabel('SPOLOČNÝ PIN', { exact: true }).fill(PIN);
  await page.getByRole('button', { name: 'Pokračovať k stolom' }).click();
  await expect(page).toHaveURL(/\/referee\/?$/);
  await page.getByRole('button', { name: new RegExp(NAME_A) }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('MENO ROZHODCU').fill(REFEREE);
  if (opts.swap) await sheet.getByRole('button', { name: 'Vymeniť strany hráčov' }).click();
  await sheet.getByRole('radio', { name: NAME_A }).click();
  await sheet.getByRole('button', { name: 'Začať zápas' }).click();
  await expect(page).toHaveURL(/\/referee\/match\/m1$/);
  await expect(panelA(page)).toBeVisible();
}

/** Taps one panel `times` times and waits until the server has counted them all. */
async function tapPanel(page: Page, s: FakeServer, who: Player, times: number) {
  const index = who === 'A' ? 0 : 1;
  const want: [number, number] = [...s.points];
  want[index] += times;
  for (let i = 0; i < times; i += 1) {
    await (who === 'A' ? panelA(page) : panelB(page)).click();
  }
  await expect.poll(() => s.points).toEqual(want);
}

test.describe('a best-of-3 match on a phone', () => {
  test('SCO-005 AC1, AC2, AC4: the taps add points on the panels, the serve and the score show, Undo is always there and takes back one point, and the targets are 44 px', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-webkit', 'phone size only');
    const s = await stubMatch(page);
    await signInAndStart(page);
    await expect(panelA(page)).toHaveAccessibleName(/body 0/);
    // The first server marks his panel only (RUL-002); Undo is on the screen from the start.
    await expect(panelA(page).getByTestId('serving')).toBeVisible();
    await expect(panelB(page).getByTestId('serving')).toHaveCount(0);
    await expect(undoButton(page)).toBeVisible();
    for (const target of [panelA(page), panelB(page), undoButton(page)]) {
      const box = await target.boundingBox();
      // Layout rounds sub-pixels (a 44 px target can measure 43.9999): compare to two decimals.
      expect(Math.round((box?.height ?? 0) * 100) / 100).toBeGreaterThanOrEqual(44);
      expect(Math.round((box?.width ?? 0) * 100) / 100).toBeGreaterThanOrEqual(44);
    }
    await tapPanel(page, s, 'A', 2);
    await expect(panelA(page)).toHaveAccessibleName(/body 2/);
    // After two points the serve passes to the other player (RUL-002): the chip moves, and only one panel has it.
    await expect(panelB(page).getByTestId('serving')).toBeVisible();
    await expect(panelA(page).getByTestId('serving')).toHaveCount(0);
    await tapPanel(page, s, 'A', 1);
    await tapPanel(page, s, 'B', 1);
    await expect(panelB(page)).toHaveAccessibleName(/body 1/);
    // Undo takes back the last point (B's), and only that one.
    await undoButton(page).click();
    await expect(page.getByText('Posledný krok bol vrátený.')).toBeVisible();
    await expect.poll(() => s.points).toEqual([3, 0]);
    await expect(panelA(page)).toHaveAccessibleName(/body 3/);
    await expect(panelB(page)).toHaveAccessibleName(/body 0/);
    await expect(undoButton(page)).toBeEnabled();
    expectMutationsWellFormed(s);
  });

  test('SCO-006 AC1, AC3: the finished set asks to finish it; Cancel keeps the set open, a forced click adds no point, and Undo brings the panels back', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-webkit', 'phone size only');
    const s = await stubMatch(page);
    await signInAndStart(page);
    await tapPanel(page, s, 'A', 11);
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Set 1');
    await expect(dialog).toContainText('11 — 0');
    await setCancel(page).click();
    await expect(dialog).toBeHidden();
    // The set is still open: both panels are off, Undo works, and the score stays at the finished set.
    await expect(panelA(page)).toBeDisabled();
    await expect(panelB(page)).toBeDisabled();
    await expect(undoButton(page)).toBeEnabled();
    await expect.poll(() => s.points).toEqual([11, 0]);
    // A forced click on the disabled panel adds no point: no tap request leaves the phone.
    const mark = s.log.length;
    await panelA(page).click({ force: true });
    await undoButton(page).click();
    await expect(page.getByText('Posledný krok bol vrátený.')).toBeVisible();
    await expect.poll(() => s.points).toEqual([10, 0]);
    expect(s.log.slice(mark).map((m) => m.route)).toEqual(['undo']);
    // The panels are back after Undo; a point taps back to 11:0 and the set asks again.
    await expect(panelA(page)).toBeEnabled();
    await expect(panelB(page)).toBeEnabled();
    await tapPanel(page, s, 'A', 1);
    await expect(dialog).toBeVisible();
    expectMutationsWellFormed(s);
  });

  test('SCO-006 AC2: Confirm stores the set and opens the next one at 0:0', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-webkit', 'phone size only');
    const s = await stubMatch(page);
    await signInAndStart(page);
    await tapPanel(page, s, 'A', 11);
    await expect(setConfirm(page)).toBeEnabled();
    await setConfirm(page).click();
    await expect(page.getByText('Set 2', { exact: true })).toBeVisible();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(panelA(page)).toHaveAccessibleName(/body 0/);
    await expect(panelB(page)).toHaveAccessibleName(/body 0/);
    await expect.poll(() => s.sets).toEqual([1, 0]);
    await expect.poll(() => s.currentSet).toBe(2);
    expectMutationsWellFormed(s);
  });

  test('SCO-015 AC5: the panels stand as the players were set at the start, and swap sides after each confirmed set', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-webkit', 'phone size only');
    const s = await stubMatch(page);
    await signInAndStart(page, { swap: true });
    await expect.poll(() => s.startLeft).toBe('B');
    const leftOf = async (panel: ReturnType<typeof panelA>) => (await panel.boundingBox())!.x;
    expect(await leftOf(panelB(page))).toBeLessThan(await leftOf(panelA(page)));
    await tapPanel(page, s, 'A', 11);
    await setConfirm(page).click();
    await expect(page.getByText('Set 2', { exact: true })).toBeVisible();
    await expect.poll(async () => (await leftOf(panelA(page))) < (await leftOf(panelB(page)))).toBe(true);
    expectMutationsWellFormed(s);
  });

  test('SCO-015 AC8: in the deciding set the 5th point opens the change-of-ends popup; panels are blocked, Rozumiem dismisses it, and an undo below 5 then 5 again shows it again', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-webkit', 'phone size only');
    const s = await stubMatch(page);
    await signInAndStart(page);
    const ends = page.getByRole('dialog', { name: 'Výmena strán', exact: true });
    const ok = ends.getByRole('button', { name: 'Rozumiem' });
    // Set 1 to Jozef Horváth, set 2 to Mária Kováčová: set 3 is the deciding set of the best of 3.
    await tapPanel(page, s, 'A', 11);
    await setConfirm(page).click();
    await expect(page.getByText('Set 2', { exact: true })).toBeVisible();
    // No popup at 5 points outside the deciding set.
    await tapPanel(page, s, 'B', 5);
    await expect(ends).toHaveCount(0);
    await tapPanel(page, s, 'B', 6);
    await setConfirm(page).click();
    await expect(page.getByText('Set 3', { exact: true })).toBeVisible();
    await tapPanel(page, s, 'A', 4);
    await expect(ends).toHaveCount(0);
    await tapPanel(page, s, 'A', 1);
    await expect(ends).toBeVisible();
    // The dismiss button is a large target on the 390x844 phone.
    await expect(ok).toBeEnabled();
    const box = (await ok.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    // While it is open a tap on the panels adds no point.
    await expect(panelA(page)).toBeDisabled();
    await expect(panelB(page)).toBeDisabled();
    expect(s.points).toEqual([5, 0]);
    await ok.click();
    await expect(ends).toHaveCount(0);
    // Below 5 and back to 5: the popup shows again; its own Späť takes the point back and closes it.
    await undoButton(page).click();
    await expect.poll(() => s.points).toEqual([4, 0]);
    await tapPanel(page, s, 'A', 1);
    await expect(ends).toBeVisible();
    await ends.getByRole('button', { name: 'Späť' }).click();
    await expect.poll(() => s.points).toEqual([4, 0]);
    await expect(ends).toHaveCount(0);
    expectMutationsWellFormed(s);
  });

  test('SCO-007 AC1, AC2, AC3: the won match asks the result with every set; Confirm completes it, and the referee is back on the list with the match gone', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone-webkit', 'phone size only');
    const s = await stubMatch(page);
    await signInAndStart(page);
    // Set 1 to 11:0 and confirmed; set 2 to 11:0 and confirmed: two sets won, the match is decided.
    await tapPanel(page, s, 'A', 11);
    await setConfirm(page).click();
    await expect(page.getByText('Set 2', { exact: true })).toBeVisible();
    await tapPanel(page, s, 'A', 11);
    await setConfirm(page).click();
    // SCO-007 AC1: the result popup names the sets and the points of each set.
    await expect(finishDialog(page)).toBeVisible();
    await expect(finishDialog(page)).toContainText('Sety 2 — 0');
    await expect(setList(page)).toHaveText(['Set 1: 11 — 0', 'Set 2: 11 — 0']);
    await expect(finishDialog(page).getByText(NAME_A, { exact: true })).toBeVisible();
    await expect(finishDialog(page).getByText(NAME_B, { exact: true })).toBeVisible();
    // SCO-007 AC2: Confirm completes the match, and the referee goes back to the list with a notice.
    await finishConfirm(page).click();
    await expect(page).toHaveURL(/\/referee\/?$/);
    // The notice is on the list, so the list has rendered before the match is looked for: it is gone from the list.
    await expect(page.getByRole('status').filter({ hasText: 'Zápas je ukončený a výsledok je uložený.' })).toBeVisible();
    await expect(page.getByText(NAME_A, { exact: true })).toHaveCount(0);
    await expect.poll(() => s.completed).toBe(true);
    await expect.poll(() => s.sets).toEqual([2, 0]);
    expectMutationsWellFormed(s);
  });
});
