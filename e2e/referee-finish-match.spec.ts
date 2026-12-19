import { expect, test, type Page, type Route } from '@playwright/test';

// SCO-007 items 1 and 3 at phone and TV size (the projects phone-webkit and tv-webkit). The server is a fake at the real
// paths (GET /api/referee/matches, POST /api/referee/matches/:id/tap, /undo, /confirm-set, /finish). It keeps real state:
// points, sets, the finished sets with their points, the last tap sequence, the version, the answer of every request id,
// and whether the match is completed (a completed match is off the list, as on the real server). A list without the
// finished sets (an older server) is a switch of the fake. The real server is covered by Vitest
// (finish-match-real-server.test.tsx).

const NAME_A = 'Jozef Horváth';
const NAME_B = 'Mária Kováčová';

interface FinishedSet {
  index: number;
  pointsA: number;
  pointsB: number;
}

interface FakeServer {
  bestOf: 3 | 5 | 7;
  points: [number, number];
  sets: [number, number];
  currentSet: number;
  /** The finished sets with their points, in order (the list's `games`). */
  games: FinishedSet[];
  lastSeq: number;
  version: number;
  /** Who scored each point, in order: what an undo takes back. */
  history: Array<'A' | 'B'>;
  answers: Map<string, { status: number; body: unknown }>;
  /** Every finish request that arrived, with its request id. */
  finishIds: string[];
  /** The match is stored as completed: it is off the list. */
  completed: boolean;
  /** How many finish answers are lost (applied, then no answer): the screen sends the same request again. */
  loseFinishes: number;
  /** When set, every finish is refused with this code and nothing is stored. */
  refuseFinish: string | null;
  /** False: the list is an older reply without the finished sets (`games` missing). */
  withGames: boolean;
  /** A walkover ended the match: every finish is refused with the completed state, whose sets are not the referee's. */
  walkover: boolean;
  /** Each finish answer waits this long before it is sent (the list is read again meanwhile). */
  slowFinishMs: number;
  names: [string, string];
}

function neededToWin(bestOf: number) {
  return Math.ceil(bestOf / 2);
}

function matchOf(server: FakeServer) {
  return {
    id: 'm1',
    version: server.version,
    status: 'in_play',
    stage: 'group',
    round: 1,
    queuePosition: 0,
    divisionName: 'Muži 18-35',
    groupName: 'Skupina A',
    playerA: { id: 'a', name: server.names[0] },
    playerB: { id: 'b', name: server.names[1] },
    refereeName: 'Dušan Hudák',
    lock: 'own',
    calledAt: null,
    noShowAt: null,
    bestOf: server.bestOf,
    score: {
      currentSet: server.currentSet,
      pointsA: server.points[0],
      pointsB: server.points[1],
      setsA: server.sets[0],
      setsB: server.sets[1],
      lastTapSeq: server.lastSeq,
      // SCO-007 AC1: the finished sets, the same source as the sets count of the list.
      ...(server.withGames ? { games: server.games.map((g) => ({ ...g })) } : {}),
    },
  };
}

const finishedSet = (a: number, b: number) => (a >= 11 || b >= 11) && Math.abs(a - b) >= 2;
const wonMatch = (server: FakeServer) => server.sets[0] >= neededToWin(server.bestOf) || server.sets[1] >= neededToWin(server.bestOf);

/** One tap, applied once: out of order is a CONFLICT. */
function applyTap(server: FakeServer, seq: number, player: 'A' | 'B') {
  if (seq !== server.lastSeq + 1) return { status: 409, body: { code: 'CONFLICT', match: null } };
  server.lastSeq = seq;
  server.points[player === 'A' ? 0 : 1] += 1;
  server.history.push(player);
  return {
    status: 200,
    body: { tap: { seq, version: server.version, currentSet: server.currentSet, points: [...server.points], sets: [...server.sets], server: 'A', setFinished: finishedSet(server.points[0], server.points[1]), matchWon: false } },
  };
}

/** The confirm of a finished set: stores it, opens the next set (or none when the match is won) and raises the version. */
function applyConfirm(server: FakeServer, seq: number) {
  if (seq !== server.lastSeq + 1) return { status: 409, body: { code: 'CONFLICT', match: null } };
  if (!finishedSet(server.points[0], server.points[1])) return { status: 409, body: { code: 'INVALID_STATE', match: null } };
  const winner = server.points[0] > server.points[1] ? 0 : 1;
  const index = server.currentSet;
  server.sets[winner] += 1;
  server.version += 1;
  server.lastSeq = seq;
  server.games.push({ index, pointsA: server.points[0], pointsB: server.points[1] });
  const stored = { index, pointsA: server.points[0], pointsB: server.points[1], startedAt: null, endedAt: '2026-12-29T10:00:00.000Z' };
  if (wonMatch(server)) {
    // The final score stays on the live row; no set opens.
    return { status: 200, body: { confirm: { seq, version: server.version, set: stored, sets: [...server.sets], matchWon: true, next: null } } };
  }
  server.currentSet = index + 1;
  server.points = [0, 0];
  return { status: 200, body: { confirm: { seq, version: server.version, set: stored, sets: [...server.sets], matchWon: false, next: { currentSet: server.currentSet, points: [0, 0], server: 'A' } } } };
}

/** The finish: only a won match with its sets confirmed; a completed match is refused with its state (the refusal shows it). */
function applyFinish(server: FakeServer, seq: number) {
  if (server.walkover) return { status: 409, body: { code: 'INVALID_STATE', match: { id: 'm1', version: server.version, status: 'completed', bestOf: server.bestOf, live: null, games: [] } } };
  if (server.refuseFinish !== null) return { status: 409, body: { code: server.refuseFinish, match: { id: 'm1', version: server.version, status: 'in_play', bestOf: server.bestOf, live: null, games: [] } } };
  if (server.completed) return { status: 409, body: { code: 'INVALID_STATE', match: { id: 'm1', version: server.version, status: 'completed', bestOf: server.bestOf, live: null, games: server.games.map((g) => ({ ...g })) } } };
  if (!wonMatch(server)) return { status: 409, body: { code: 'INVALID_STATE', match: null } };
  if (seq !== server.lastSeq + 1) return { status: 409, body: { code: 'CONFLICT', match: null } };
  const winner = server.sets[0] > server.sets[1] ? 'A' : 'B';
  server.version += 1;
  server.lastSeq = seq;
  server.completed = true;
  return { status: 200, body: { finish: { seq, version: server.version, status: 'completed', winner, sets: [...server.sets], games: [] } } };
}

/** The last point taken back; the score is the server's again. */
function applyUndo(server: FakeServer, seq: number) {
  if (seq !== server.lastSeq + 1) return { status: 409, body: { code: 'CONFLICT', match: null } };
  const last = server.history.pop();
  if (last === undefined) return { status: 409, body: { code: 'NOTHING_TO_UNDO', match: null } };
  server.lastSeq = seq;
  server.points[last === 'A' ? 0 : 1] -= 1;
  return { status: 200, body: { undo: { seq, version: server.version, currentSet: server.currentSet, points: [...server.points], sets: [...server.sets], server: 'A', reopened: false, setFinished: false, matchWon: false } } };
}

async function stubScoring(
  page: Page,
  start: {
    points: [number, number];
    sets?: [number, number];
    currentSet?: number;
    games?: FinishedSet[];
    lastSeq: number;
    bestOf?: 3 | 5 | 7;
    names?: [string, string];
    withGames?: boolean;
  },
): Promise<FakeServer> {
  const server: FakeServer = {
    bestOf: start.bestOf ?? 3,
    points: [...start.points],
    sets: [...(start.sets ?? [0, 0])],
    currentSet: start.currentSet ?? 1,
    games: (start.games ?? []).map((g) => ({ ...g })),
    lastSeq: start.lastSeq,
    version: 3,
    history: [],
    answers: new Map(),
    finishIds: [],
    completed: false,
    loseFinishes: 0,
    refuseFinish: null,
    withGames: start.withGames ?? true,
    walkover: false,
    slowFinishMs: 0,
    names: start.names ?? [NAME_A, NAME_B],
  };
  await page.route((url) => url.pathname === '/api/referee/t/e2e/matches', async (route) => {
    const matches = server.completed ? [] : [matchOf(server)];
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ tables: [{ id: 't1', label: '1', status: matches.length ? 'in_play' : 'free', matches }], rest: [] }),
    });
  });
  await page.route((url) => /^\/api\/referee\/t\/e2e\/matches\/[^/]+\/(tap|undo|confirm-set|finish)$/.test(url.pathname), async (route: Route) => {
    const path = new URL(route.request().url()).pathname;
    const requestId = (await route.request().headerValue('x-request-id')) ?? '';
    const body = route.request().postDataJSON() as { seq: number; player?: 'A' | 'B' };
    let answer = server.answers.get(requestId);
    if (!answer) {
      if (path.endsWith('/finish')) answer = applyFinish(server, body.seq);
      else if (path.endsWith('/confirm-set')) answer = applyConfirm(server, body.seq);
      else if (path.endsWith('/undo')) answer = applyUndo(server, body.seq);
      else answer = applyTap(server, body.seq, body.player ?? 'A');
      server.answers.set(requestId, answer);
    }
    if (path.endsWith('/finish')) {
      server.finishIds.push(requestId);
      if (server.loseFinishes > 0) {
        // Applied, but the answer is lost: the screen sends the same request id again and gets the stored answer.
        server.loseFinishes -= 1;
        await route.abort('failed');
        return;
      }
      if (server.slowFinishMs > 0) await new Promise((resolve) => setTimeout(resolve, server.slowFinishMs));
    }
    await route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.body) });
  });
  return server;
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

const panelA = (page: Page, name = NAME_A) => page.getByRole('button', { name: new RegExp(`^${name}, sety`) });
const finishDialog = (page: Page) => page.getByRole('dialog', { name: 'Potvrdiť výsledok zápasu', exact: true });
const finishConfirm = (page: Page) => page.getByRole('button', { name: 'Potvrdiť výsledok', exact: true });
const finishCancel = (page: Page) => page.getByRole('button', { name: 'Pokračovať v zápase', exact: true });
const finishOpen = (page: Page) => page.getByRole('button', { name: 'Potvrdiť výsledok zápasu', exact: true });
const setConfirm = (page: Page) => page.getByRole('button', { name: 'Potvrdiť ukončenie setu', exact: true });
const undoButton = (page: Page) => page.getByRole('button', { name: 'Späť', exact: true });
const setList = (page: Page) => finishDialog(page).locator('.ref-finish-match-sets li');

// Two sets won by A, the deciding one (11:9) included: the list carries both, the sets count is counted from them.
const TWO_SETS: FinishedSet[] = [
  { index: 1, pointsA: 11, pointsB: 5 },
  { index: 2, pointsA: 11, pointsB: 9 },
];

test('SCO-007 AC1, AC3: the finishing set asks the set; the confirmed set asks the result with every set; the result is stored, the referee goes back to the list with the notice once, and the match is gone from the list', async ({ page }) => {
  // One set won by A already (2 sets needed in a best of 3): the first set is 11:5, the second is finished by the taps.
  const server = await stubScoring(page, { points: [10, 9], sets: [1, 0], currentSet: 2, games: [{ index: 1, pointsA: 11, pointsB: 5 }], lastSeq: 20 });
  await page.goto('/t/e2e/referee/match/m1');
  await panelA(page).click();
  // SCO-006: the set question first; it is not the result question.
  await expect(setConfirm(page)).toBeVisible();
  await expect(setConfirm(page)).toBeEnabled();
  await setConfirm(page).click();
  // SCO-007 AC1: the won match asks the result, with the names, the sets and the points of every set.
  await expect(finishDialog(page)).toBeVisible();
  await expect(finishDialog(page)).toContainText('Sety 2 — 0');
  await expect(setList(page)).toHaveCount(2);
  await expect(setList(page).nth(0)).toHaveText('Set 1: 11 — 5');
  await expect(setList(page).nth(1)).toHaveText('Set 2: 11 — 9');
  await expect(finishDialog(page).getByText(NAME_A, { exact: true })).toBeVisible();
  await expect(finishDialog(page).getByText(NAME_B, { exact: true })).toBeVisible();
  // The safe button starts, the buttons are 44 px, and the sheet is described by its result.
  await expect(finishCancel(page)).toBeFocused();
  for (const button of [finishConfirm(page), finishCancel(page)]) {
    const box = await button.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await expect(finishDialog(page)).toHaveAttribute('aria-describedby', /ref-finish-match-score/);
  await noOverflow(page);
  await expect(finishConfirm(page)).toBeEnabled();
  await finishConfirm(page).click();
  // SCO-007 AC3: back to the list, with the notice, and the match no longer shown there.
  await expect(page).toHaveURL(/\/referee\/?$/);
  await expect(page.getByRole('status').filter({ hasText: 'Zápas je ukončený a výsledok je uložený.' })).toBeVisible();
  await expect(page.getByText(NAME_A, { exact: true })).toHaveCount(0);
  expect(server.finishIds).toHaveLength(1);
  expect(server.completed).toBe(true);
  await noOverflow(page);
  // Once: a reload of the list does not repeat the notice.
  await page.reload();
  await expect(page.getByRole('status').filter({ hasText: 'Zápas je ukončený a výsledok je uložený.' })).toHaveCount(0);
});

test('SCO-007 AC3: a match stored as completed does not ask the result again on a reload; the screen says the match is not found', async ({ page }) => {
  const server = await stubScoring(page, { points: [11, 9], sets: [2, 0], currentSet: 2, games: TWO_SETS, lastSeq: 30 });
  server.completed = true;
  await page.goto('/t/e2e/referee/match/m1');
  await expect(page.getByText('Zápas sa nenašiel.', { exact: false })).toBeVisible();
  await expect(finishDialog(page)).toHaveCount(0);
  expect(server.finishIds).toHaveLength(0);
});

test('SCO-007 AC1: a reload with a won but unfinished match asks the result by itself with every set; Cancel keeps it open and the visible button brings the question back', async ({ page }) => {
  await stubScoring(page, { points: [11, 9], sets: [2, 0], currentSet: 2, games: TWO_SETS, lastSeq: 30 });
  await page.goto('/t/e2e/referee/match/m1');
  await expect(finishDialog(page)).toBeVisible();
  await expect(finishDialog(page)).toContainText('Sety 2 — 0');
  await expect(setList(page)).toHaveText(['Set 1: 11 — 5', 'Set 2: 11 — 9']);
  await finishCancel(page).click();
  await expect(finishDialog(page)).toHaveCount(0);
  await expect(undoButton(page)).toBeEnabled();
  await expect(panelA(page)).toBeDisabled();
  await finishOpen(page).click();
  await expect(finishDialog(page)).toBeVisible();
});

test('SCO-007 AC1: an older reply without the finished sets shows the sets only, and the question still works', async ({ page }) => {
  const server = await stubScoring(page, { points: [11, 9], sets: [2, 0], currentSet: 2, games: TWO_SETS, lastSeq: 30, withGames: false });
  await page.goto('/t/e2e/referee/match/m1');
  await expect(finishDialog(page)).toBeVisible();
  await expect(finishDialog(page)).toContainText('Sety 2 — 0');
  await expect(setList(page)).toHaveCount(0);
  await expect(finishConfirm(page)).toBeEnabled();
  await finishConfirm(page).click();
  await expect(page).toHaveURL(/\/referee\/?$/);
  expect(server.completed).toBe(true);
});

test('SCO-007 AC3: a lost answer for the result is sent again with the same request id, and the match is stored', async ({ page }) => {
  const server = await stubScoring(page, { points: [11, 9], sets: [2, 0], currentSet: 2, games: TWO_SETS, lastSeq: 30 });
  server.loseFinishes = 1;
  await page.goto('/t/e2e/referee/match/m1');
  await expect(finishConfirm(page)).toBeEnabled();
  await finishConfirm(page).click();
  await expect(page).toHaveURL(/\/referee\/?$/);
  await expect(page.getByRole('status').filter({ hasText: 'Zápas je ukončený a výsledok je uložený.' })).toBeVisible();
  expect(server.finishIds).toHaveLength(2);
  expect(server.finishIds[0]).toBe(server.finishIds[1]);
  expect(server.completed).toBe(true);
});

test('SCO-007 AC3: the answer is lost and the match leaves the list before the answer comes: the question keeps its names, and the stored answer goes back to the list', async ({ page }) => {
  const server = await stubScoring(page, { points: [11, 9], sets: [2, 0], currentSet: 2, games: TWO_SETS, lastSeq: 30 });
  server.loseFinishes = 1;
  server.slowFinishMs = 4500;
  await page.goto('/t/e2e/referee/match/m1');
  await expect(finishConfirm(page)).toBeEnabled();
  await finishConfirm(page).click();
  // The lost answer: the match is stored, so the list is read again without it while the answer is out (the list is polled).
  await expect.poll(() => server.finishIds.length).toBe(1);
  await page.waitForTimeout(4000);
  await expect(finishDialog(page).getByText(NAME_A, { exact: true })).toBeVisible();
  await expect(page.getByText('Zápas sa nenašiel.', { exact: false })).toHaveCount(0);
  await expect(page).toHaveURL(/\/referee\/match\/m1/);
  // The same request id is answered with the stored result: the referee goes back to the list with the notice.
  await expect(page).toHaveURL(/\/referee\/?$/, { timeout: 15_000 });
  await expect(page.getByRole('status').filter({ hasText: 'Zápas je ukončený a výsledok je uložený.' })).toBeVisible();
  expect(server.finishIds[0]).toBe(server.finishIds[1]);
  expect(server.completed).toBe(true);
});

test('SCO-007 AC3: a walkover that ended the match while the question was open is not shown as stored; the screen says the result did not save', async ({ page }) => {
  const server = await stubScoring(page, { points: [11, 9], sets: [2, 0], currentSet: 2, games: TWO_SETS, lastSeq: 30 });
  await page.goto('/t/e2e/referee/match/m1');
  await expect(finishConfirm(page)).toBeEnabled();
  server.walkover = true;
  server.completed = true;
  await finishConfirm(page).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Výsledok sa nedal uložiť' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Zápas je ukončený a výsledok je uložený.' })).toHaveCount(0);
  await expect(page).not.toHaveURL(/\/referee\/?$/);
  expect(server.finishIds).toHaveLength(1);
});

test('SCO-007 AC3: a refused result says it is not stored; the question closes and does not come back by itself', async ({ page }) => {
  const server = await stubScoring(page, { points: [11, 9], sets: [2, 0], currentSet: 2, games: TWO_SETS, lastSeq: 30 });
  server.refuseFinish = 'STALE_VERSION';
  await page.goto('/t/e2e/referee/match/m1');
  await expect(finishConfirm(page)).toBeEnabled();
  await finishConfirm(page).click();
  await expect(finishDialog(page)).toHaveCount(0);
  await expect(page.getByRole('alert').filter({ hasText: 'výsledok sa neuložil' })).toBeVisible();
  expect(server.completed).toBe(false);
  await expect(finishDialog(page)).toHaveCount(0);
  await expect(finishOpen(page)).toBeVisible();
});

test('SCO-007 AC1: a best of 7 with long names and 4:3 in sets reads on a phone: every set is listed, names wrap, and the buttons stay in view', async ({ page }) => {
  const longA = 'Alexandra Kováčová-Hudáková z Horného konca';
  const longB = 'Bartolomej Šimkovič-Trnavský';
  // Seven sets: A won 1, 3, 5 and 7 (4 sets), B won 2, 4 and 6 (3 sets). The deciding seventh set is 11:4.
  const games: FinishedSet[] = [
    { index: 1, pointsA: 11, pointsB: 5 },
    { index: 2, pointsA: 5, pointsB: 11 },
    { index: 3, pointsA: 11, pointsB: 9 },
    { index: 4, pointsA: 9, pointsB: 11 },
    { index: 5, pointsA: 11, pointsB: 7 },
    { index: 6, pointsA: 7, pointsB: 11 },
    { index: 7, pointsA: 11, pointsB: 4 },
  ];
  await stubScoring(page, { points: [11, 4], sets: [4, 3], currentSet: 7, games, lastSeq: 60, bestOf: 7, names: [longA, longB] });
  await page.goto('/t/e2e/referee/match/m1');
  await expect(finishDialog(page)).toBeVisible();
  await expect(finishDialog(page)).toContainText('Sety 4 — 3');
  await expect(setList(page)).toHaveCount(7);
  await expect(setList(page).nth(6)).toHaveText('Set 7: 11 — 4');
  await expect(finishDialog(page).getByText(longA, { exact: true })).toBeVisible();
  await expect(finishDialog(page).getByText(longB, { exact: true })).toBeVisible();
  await noOverflow(page);
  // The buttons are on the screen, not under its bottom edge.
  const viewport = page.viewportSize();
  for (const button of [finishConfirm(page), finishCancel(page)]) {
    const box = await button.boundingBox();
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(viewport?.height ?? 0);
    await expect(button).toBeVisible();
  }
});
