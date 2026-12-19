import { expect, test, type Page, type Route } from '@playwright/test';

// SCO-006 AC1 to AC3 at phone and TV size (the projects phone-webkit and tv-webkit). The server is a fake at the real
// paths (GET /api/referee/matches, POST /api/referee/matches/:id/tap, /confirm-set, /undo). It keeps real state: points,
// sets, the last tap sequence, the version and the answer of every request id, as the real server does. The real server
// is covered by Vitest (scoring-real-server.test.tsx).

const NAME_A = 'Jozef Horváth';
const NAME_B = 'Mária Kováčová';

interface FakeServer {
  points: [number, number];
  sets: [number, number];
  currentSet: number;
  lastSeq: number;
  version: number;
  /** Who scored each point, in order: what an undo takes back. */
  history: Array<'A' | 'B'>;
  answers: Map<string, { status: number; body: unknown }>;
  /** Every confirm request that arrived, with its request id: a lost answer is sent again with the same one. */
  confirmIds: string[];
  /** How many confirm answers are lost (applied, then no answer): the screen sends the same request again. */
  loseConfirms: number;
  /** When set, every confirm is refused with this code (the set is not stored). */
  refuseConfirm: string | null;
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
    playerA: { id: 'a', name: NAME_A },
    playerB: { id: 'b', name: NAME_B },
    refereeName: 'Dušan Hudák',
    lock: 'own',
    calledAt: null,
    noShowAt: null,
    bestOf: 3,
    score: {
      currentSet: server.currentSet,
      pointsA: server.points[0],
      pointsB: server.points[1],
      setsA: server.sets[0],
      setsB: server.sets[1],
      lastTapSeq: server.lastSeq,
    },
  };
}

const finished = (a: number, b: number) => (a >= 11 || b >= 11) && Math.abs(a - b) >= 2;

/** One tap, applied once: out of order is a CONFLICT. */
function applyTap(server: FakeServer, seq: number, player: 'A' | 'B') {
  if (seq !== server.lastSeq + 1) return { status: 409, body: { code: 'CONFLICT', match: null } };
  server.lastSeq = seq;
  server.points[player === 'A' ? 0 : 1] += 1;
  server.history.push(player);
  return { status: 200, body: { tap: { seq, version: server.version, currentSet: server.currentSet, points: [...server.points], sets: [...server.sets], server: 'A', setFinished: finished(server.points[0], server.points[1]), matchWon: false } } };
}

/** The confirm of a finished set: stores it, opens the next set (or none when the match is won) and raises the version. */
function applyConfirm(server: FakeServer, seq: number) {
  if (server.refuseConfirm !== null) return { status: 409, body: { code: server.refuseConfirm, match: null } };
  if (seq !== server.lastSeq + 1) return { status: 409, body: { code: 'CONFLICT', match: null } };
  if (!finished(server.points[0], server.points[1])) return { status: 409, body: { code: 'INVALID_STATE', match: null } };
  const winner = server.points[0] > server.points[1] ? 0 : 1;
  const index = server.currentSet;
  server.sets[winner] += 1;
  server.version += 1;
  server.lastSeq = seq;
  const won = server.sets[winner] >= 2;
  const stored = { index, pointsA: server.points[0], pointsB: server.points[1], startedAt: null, endedAt: '2026-12-29T10:00:00.000Z' };
  if (won) {
    // The final score stays on the live row; no set opens.
    return { status: 200, body: { confirm: { seq, version: server.version, set: stored, sets: [...server.sets], matchWon: true, next: null } } };
  }
  server.currentSet = index + 1;
  server.points = [0, 0];
  return { status: 200, body: { confirm: { seq, version: server.version, set: stored, sets: [...server.sets], matchWon: false, next: { currentSet: server.currentSet, points: [0, 0], server: 'A' } } } };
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

async function stubScoring(page: Page, start: { points: [number, number]; lastSeq: number }): Promise<FakeServer> {
  const server: FakeServer = {
    points: [...start.points],
    sets: [0, 0],
    currentSet: 1,
    lastSeq: start.lastSeq,
    version: 3,
    history: [],
    answers: new Map(),
    confirmIds: [],
    loseConfirms: 0,
    refuseConfirm: null,
  };
  await page.route((url) => url.pathname === '/api/referee/t/e2e/matches', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ tables: [{ id: 't1', label: '1', status: 'in_play', matches: [matchOf(server)] }], rest: [] }) });
  });
  await page.route((url) => /^\/api\/referee\/t\/e2e\/matches\/[^/]+\/(tap|undo|confirm-set)$/.test(url.pathname), async (route: Route) => {
    const path = new URL(route.request().url()).pathname;
    const requestId = (await route.request().headerValue('x-request-id')) ?? '';
    const body = route.request().postDataJSON() as { seq: number; player?: 'A' | 'B' };
    let answer = server.answers.get(requestId);
    if (!answer) {
      if (path.endsWith('/confirm-set')) {
        answer = applyConfirm(server, body.seq);
      } else if (path.endsWith('/undo')) {
        answer = applyUndo(server, body.seq);
      } else {
        answer = applyTap(server, body.seq, body.player ?? 'A');
      }
      server.answers.set(requestId, answer);
    }
    if (path.endsWith('/confirm-set')) server.confirmIds.push(requestId);
    if (path.endsWith('/confirm-set') && server.loseConfirms > 0) {
      // Applied, but the answer is lost: the screen sends the same request id again and gets the stored answer.
      server.loseConfirms -= 1;
      await route.abort('failed');
      return;
    }
    await route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.body) });
  });
  return server;
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

const panelA = (page: Page) => page.getByRole('button', { name: new RegExp(`^${NAME_A}, sety`) });
const dialog = (page: Page) => page.getByRole('dialog');
const confirmButton = (page: Page) => page.getByRole('button', { name: 'Potvrdiť ukončenie setu', exact: true });
const cancelButton = (page: Page) => page.getByRole('button', { name: 'Pokračovať v hre', exact: true });
const undoButton = (page: Page) => page.getByRole('button', { name: 'Späť', exact: true });

test('SCO-006 AC1, AC3: the finishing point asks the set by itself; the question starts on the safe button, buttons are 44 px, and Cancel keeps the set open', async ({ page }) => {
  await stubScoring(page, { points: [10, 9], lastSeq: 20 });
  await page.goto('/t/e2e/referee/match/m1');
  await panelA(page).click();
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page)).toContainText('Set 1');
  await expect(dialog(page)).toContainText(NAME_A);
  await expect(dialog(page)).toContainText(NAME_B);
  await expect(dialog(page)).toContainText('11 — 9');
  // The start is the safe button, and Confirm is off for the first moment after the question opens.
  await expect(cancelButton(page)).toBeFocused();
  for (const button of [confirmButton(page), cancelButton(page)]) {
    const box = await button.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await noOverflow(page);
  await expect(confirmButton(page)).toBeEnabled();
  await cancelButton(page).click();
  await expect(dialog(page)).toBeHidden();
  // The set is still open: no point is taken, Undo works, and the question is only brought back by its button.
  await expect(panelA(page)).toBeDisabled();
  await expect(undoButton(page)).toBeEnabled();
  await expect(dialog(page)).toBeHidden();
  await page.getByRole('button', { name: 'Potvrdiť ukončenie setu', exact: true }).click();
  await expect(dialog(page)).toBeVisible();
});

test('SCO-006 AC2: Confirm stores the set and opens the next one at 0:0; a lost confirm answer is sent again with the same request id', async ({ page }) => {
  const server = await stubScoring(page, { points: [10, 9], lastSeq: 20 });
  server.loseConfirms = 1;
  await page.goto('/t/e2e/referee/match/m1');
  await panelA(page).click();
  await expect(dialog(page)).toBeVisible();
  await expect(confirmButton(page)).toBeEnabled();
  await confirmButton(page).click();
  await expect(page.getByText('Set 2', { exact: true })).toBeVisible();
  await expect(dialog(page)).toBeHidden();
  await expect(panelA(page)).toContainText('0');
  expect(server.confirmIds).toHaveLength(2);
  expect(server.confirmIds[0]).toBe(server.confirmIds[1]);
  expect(server.version).toBe(4);
  await noOverflow(page);
});

test('SCO-006 AC3: Tab stays inside the question, Escape cancels it and focus goes back to Undo', async ({ page }) => {
  await stubScoring(page, { points: [10, 9], lastSeq: 20 });
  await page.goto('/t/e2e/referee/match/m1');
  await panelA(page).click();
  await expect(dialog(page)).toBeVisible();
  await expect(confirmButton(page)).toBeEnabled();
  for (let i = 0; i < 5; i += 1) {
    await page.keyboard.press('Tab');
    const inside = await page.evaluate(() => {
      const sheet = document.querySelector('[role="dialog"]');
      return sheet !== null && sheet.contains(document.activeElement);
    });
    expect(inside).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
  await expect(undoButton(page)).toBeFocused();
});

test('SCO-006 AC2: a refused confirm says the set was not stored, and the question waits for the visible button', async ({ page }) => {
  const server = await stubScoring(page, { points: [10, 9], lastSeq: 20 });
  server.refuseConfirm = 'STALE_VERSION';
  await page.goto('/t/e2e/referee/match/m1');
  await panelA(page).click();
  await expect(dialog(page)).toBeVisible();
  await expect(confirmButton(page)).toBeEnabled();
  await confirmButton(page).click();
  await expect(dialog(page)).toBeHidden();
  await expect(page.getByRole('alert').filter({ hasText: 'Zápas sa medzitým zmenil, set sa nepotvrdil' })).toBeVisible();
  expect(server.version).toBe(3);
  await expect(page.getByRole('button', { name: 'Potvrdiť ukončenie setu', exact: true })).toBeVisible();
});
