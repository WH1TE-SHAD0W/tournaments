import { expect, test, type Page } from '@playwright/test';

// #417: a best-of-3 match scored on a phone from sign-in to the result (SCO-005 AC1, AC2, AC4; SCO-006 AC1 to AC3;
// SCO-007 AC1 to AC3). Phone project only (390x844, WebKit). The server is a fake at the real paths (signin, list,
// start, tap, undo, confirm-set, finish). It keeps real state: points, sets, finished sets, the last tap sequence, the
// version, the answer of every request id, and whether the match is completed (off the list), as the real server does.
// The real server is covered by Vitest.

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

interface FakeServer {
  signedIn: boolean;
  started: boolean;
  refereeName: string | null;
  firstServer: Player | null;
  version: number;
  points: [number, number];
  sets: [number, number];
  currentSet: number;
  games: FinishedSet[];
  lastSeq: number;
  /** Who scored each point in the current set, in order: what an undo takes back. */
  history: Player[];
  answers: Map<string, { status: number; body: unknown }>;
  completed: boolean;
}

const finishedSet = (a: number, b: number) => (a >= 11 || b >= 11) && Math.abs(a - b) >= 2;

function applyTap(s: FakeServer, seq: number, player: Player) {
  if (seq !== s.lastSeq + 1) return { status: 409, body: { code: 'CONFLICT', match: null } };
  s.lastSeq = seq;
  s.points[player === 'A' ? 0 : 1] += 1;
  s.history.push(player);
  return {
    status: 200,
    body: { tap: { seq, version: s.version, currentSet: s.currentSet, points: [...s.points], sets: [...s.sets], server: 'A', setFinished: finishedSet(s.points[0], s.points[1]), matchWon: false } },
  };
}

function applyUndo(s: FakeServer, seq: number) {
  if (seq !== s.lastSeq + 1) return { status: 409, body: { code: 'CONFLICT', match: null } };
  const last = s.history.pop();
  if (last === undefined) return { status: 409, body: { code: 'NOTHING_TO_UNDO', match: null } };
  s.lastSeq = seq;
  s.points[last === 'A' ? 0 : 1] -= 1;
  return { status: 200, body: { undo: { seq, version: s.version, currentSet: s.currentSet, points: [...s.points], sets: [...s.sets], server: 'A', reopened: false, setFinished: false, matchWon: false } } };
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
  const stored = { index, pointsA: s.points[0], pointsB: s.points[1], startedAt: null, endedAt: '2026-12-29T10:00:00.000Z' };
  if (s.sets[winner] >= 2) {
    return { status: 200, body: { confirm: { seq, version: s.version, set: stored, sets: [...s.sets], matchWon: true, next: null } } };
  }
  s.currentSet = index + 1;
  s.points = [0, 0];
  s.history = [];
  return { status: 200, body: { confirm: { seq, version: s.version, set: stored, sets: [...s.sets], matchWon: false, next: { currentSet: s.currentSet, points: [0, 0], server: 'A' } } } };
}

/** The result is stored: the match is completed and leaves the list. */
function applyFinish(s: FakeServer, seq: number) {
  if (seq !== s.lastSeq + 1) return { status: 409, body: { code: 'CONFLICT', match: null } };
  if (s.sets[0] < 2 && s.sets[1] < 2) return { status: 409, body: { code: 'INVALID_STATE', match: null } };
  s.version += 1;
  s.lastSeq = seq;
  s.completed = true;
  const winner = s.sets[0] > s.sets[1] ? 'A' : 'B';
  return { status: 200, body: { finish: { seq, version: s.version, status: 'completed', winner, sets: [...s.sets], games: [] } } };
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
    version: 3,
    points: [0, 0],
    sets: [0, 0],
    currentSet: 1,
    games: [],
    lastSeq: 0,
    history: [],
    answers: new Map(),
    completed: false,
  };
  await page.route((url) => url.pathname === '/api/referee/signin', async (route) => {
    const body = route.request().postDataJSON() as { pin?: string };
    if (body.pin === PIN) {
      s.signedIn = true;
      await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
      return;
    }
    await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'UNAUTHORIZED' }) });
  });
  await page.route((url) => url.pathname === '/api/referee/matches', async (route) => {
    if (!s.signedIn) {
      await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'UNAUTHORIZED' }) });
      return;
    }
    const matches = s.completed ? [] : [matchOf(s)];
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ tables: [{ id: 't1', label: '1', status: s.started && !s.completed ? 'in_play' : 'free', matches }], rest: [] }),
    });
  });
  await page.route((url) => /^\/api\/referee\/matches\/[^/]+\/start$/.test(url.pathname), async (route) => {
    const body = route.request().postDataJSON() as { refereeName: string; firstServer: Player };
    s.started = true;
    s.refereeName = body.refereeName;
    s.firstServer = body.firstServer;
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  await page.route((url) => /^\/api\/referee\/matches\/[^/]+\/(tap|undo|confirm-set|finish)$/.test(url.pathname), async (route) => {
    const path = new URL(route.request().url()).pathname;
    const requestId = (await route.request().headerValue('x-request-id')) ?? '';
    const body = route.request().postDataJSON() as { seq: number; player?: Player };
    let answer = s.answers.get(requestId);
    if (!answer) {
      if (path.endsWith('/finish')) answer = applyFinish(s, body.seq);
      else if (path.endsWith('/confirm-set')) answer = applyConfirm(s, body.seq);
      else if (path.endsWith('/undo')) answer = applyUndo(s, body.seq);
      else answer = applyTap(s, body.seq, body.player ?? 'A');
      s.answers.set(requestId, answer);
    }
    await route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.body) });
  });
  return s;
}

// The panel's label is "name, sety N, body N" (ScoringScreen); the start sheet also shows the name on a button.
const panelA = (page: Page) => page.getByRole('button', { name: new RegExp(`${NAME_A}, sety`) });
const panelB = (page: Page) => page.getByRole('button', { name: new RegExp(`${NAME_B}, sety`) });
const undoButton = (page: Page) => page.getByRole('button', { name: 'Späť', exact: true });
const setConfirm = (page: Page) => page.getByRole('button', { name: 'Potvrdiť ukončenie setu', exact: true });
const setCancel = (page: Page) => page.getByRole('button', { name: 'Pokračovať v hre', exact: true });
const finishDialog = (page: Page) => page.getByRole('dialog', { name: 'Potvrdiť výsledok zápasu', exact: true });
const finishConfirm = (page: Page) => page.getByRole('button', { name: 'Potvrdiť výsledok', exact: true });
const setList = (page: Page) => finishDialog(page).locator('.ref-finish-match-sets li');

/** Sign in with the PIN, start the called match with the referee's name and Jozef Horváth serving first. */
async function signInAndStart(page: Page) {
  await page.goto('/referee');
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
  test.skip(({ viewport }) => (viewport?.width ?? 0) >= 900, 'the TV project does not score a match');

  test('SCO-005 AC1, AC2, AC4: the taps add points on the panels, the serve and the score show, Undo is always there and takes back one point, and the targets are 44 px', async ({ page }) => {
    const s = await stubMatch(page);
    await signInAndStart(page);
    await expect(panelA(page)).toHaveAccessibleName(/body 0/);
    // The first server marks his panel (RUL-002); Undo is on the screen from the start.
    await expect(panelA(page).getByTestId('serving')).toBeVisible();
    await expect(undoButton(page)).toBeVisible();
    for (const target of [panelA(page), panelB(page), undoButton(page)]) {
      const box = await target.boundingBox();
      // Layout rounds sub-pixels (a 44 px target can measure 43.9999): compare to two decimals.
      expect(Math.round((box?.height ?? 0) * 100) / 100).toBeGreaterThanOrEqual(44);
      expect(Math.round((box?.width ?? 0) * 100) / 100).toBeGreaterThanOrEqual(44);
    }
    await tapPanel(page, s, 'A', 2);
    await expect(panelA(page)).toHaveAccessibleName(/body 2/);
    // After two points the serve passes to the other player (RUL-002).
    await expect(panelB(page).getByTestId('serving')).toBeVisible();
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
  });

  test('SCO-006 AC1, AC3: the finished set asks to finish it; Cancel keeps the set open and no point is added past the finished set', async ({ page }) => {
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
    expect(s.points).toEqual([11, 0]);
    await setConfirm(page).click();
    await expect(dialog).toBeVisible();
  });

  test('SCO-006 AC2: Confirm stores the set and opens the next one at 0:0', async ({ page }) => {
    const s = await stubMatch(page);
    await signInAndStart(page);
    await tapPanel(page, s, 'A', 11);
    await expect(setConfirm(page)).toBeEnabled();
    await setConfirm(page).click();
    await expect(page.getByText('Set 2', { exact: true })).toBeVisible();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(panelA(page)).toHaveAccessibleName(/body 0/);
    await expect(panelB(page)).toHaveAccessibleName(/body 0/);
    expect(s.sets).toEqual([1, 0]);
    expect(s.currentSet).toBe(2);
  });

  test('SCO-007 AC1, AC2, AC3: the won match asks the result with every set; Confirm completes it, and the referee is back on the list with the match gone', async ({ page }) => {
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
    await expect(page.getByRole('status').filter({ hasText: 'Zápas je ukončený a výsledok je uložený.' })).toBeVisible();
    // SCO-007 AC3: the completed match is no longer on the list.
    await expect(page.getByText(NAME_A, { exact: true })).toHaveCount(0);
    expect(s.completed).toBe(true);
    expect(s.sets).toEqual([2, 0]);
  });
});
