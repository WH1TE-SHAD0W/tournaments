import { expect, test, type Page, type Route } from '@playwright/test';

// SCO-005 AC1, AC2, AC4 and LIV-003 AC1 to AC3 at phone and TV size. The server is a fake at the real paths
// (GET /api/referee/matches, POST /api/referee/matches/:id/tap). It keeps real state: points, the last tap sequence
// and the version, and the answer of every request id, as the real server does; the list is built from that state.
// A queue of injected faults decides how the next taps are answered. The real server is covered by Vitest.

const LONG_NAME = 'Zuzana Balážová-Hrušovská';

type Fault =
  | { kind: 'abort'; apply?: boolean } // no answer; the tap is applied first when `apply` is true
  | { kind: 'status'; status: number; body?: unknown; headers?: Record<string, string>; apply?: boolean; hold?: Promise<void> }
  | { kind: 'hold'; release: Promise<void> }; // the answer waits until the test releases it

interface FakeServer {
  points: [number, number];
  lastSeq: number;
  version: number;
  /** Who scored each point, in order: what an undo takes back (SCO-008 item 1). */
  history: Array<'A' | 'B'>;
  answers: Map<string, unknown>;
  taps: number;
  undos: number;
  faults: Fault[];
  listDelayMs: number;
  /** A stored answer is replayed for a repeated request id; a fresh one is applied once. */
}

const MATCH = (server: FakeServer) => ({
  id: 'm1',
  version: server.version,
  status: 'in_play',
  stage: 'group',
  round: 1,
  queuePosition: 0,
  divisionName: 'Muži 18-35',
  groupName: 'Skupina A',
  playerA: { id: 'a', name: LONG_NAME },
  playerB: { id: 'b', name: 'Mária Kováčová' },
  refereeName: 'Dušan Hudák',
  lock: 'own',
  calledAt: null,
  noShowAt: null,
  bestOf: 3,
  score: { currentSet: 1, pointsA: server.points[0], pointsB: server.points[1], setsA: 0, setsB: 0, lastTapSeq: server.lastSeq },
});

function serverState(server: FakeServer) {
  return { version: server.version, bestOf: 3, live: { currentSet: 1, pointsA: server.points[0], pointsB: server.points[1], lastTapSeq: server.lastSeq }, games: [] };
}

/** One tap or one undo, applied once: a sequence number out of order is a CONFLICT; an undo with no point is NOTHING_TO_UNDO. */
function applyOnce(server: FakeServer, action: 'tap' | 'undo', body: { seq: number; player?: 'A' | 'B' }) {
  if (body.seq !== server.lastSeq + 1) return { status: 409, body: { code: 'CONFLICT', match: serverState(server) } };
  if (action === 'tap') {
    const player = body.player ?? 'A';
    server.lastSeq = body.seq;
    server.points[player === 'A' ? 0 : 1] += 1;
    server.history.push(player);
    return { status: 200, body: { tap: { seq: body.seq, version: server.version, currentSet: 1, points: [...server.points], sets: [0, 0], server: 'A', setFinished: false, matchWon: false } } };
  }
  const last = server.history.pop();
  if (last === undefined) return { status: 409, body: { code: 'NOTHING_TO_UNDO', match: serverState(server) } };
  server.lastSeq = body.seq;
  server.points[last === 'A' ? 0 : 1] -= 1;
  return { status: 200, body: { undo: { seq: body.seq, version: server.version, currentSet: 1, points: [...server.points], sets: [0, 0], server: 'A', reopened: false, setFinished: false, matchWon: false } } };
}

async function stubScoring(page: Page, faults: Fault[] = [], listDelayMs = 0) {
  const server: FakeServer = { points: [0, 0], lastSeq: 0, version: 3, history: [], answers: new Map(), taps: 0, undos: 0, faults: [...faults], listDelayMs };
  await page.route((url) => url.pathname === '/api/referee/t/e2e/matches', async (route) => {
    if (server.listDelayMs > 0) {
      const delay = server.listDelayMs;
      server.listDelayMs = 0;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ tables: [{ id: 't1', label: '1', status: 'in_play', matches: [MATCH(server)] }], rest: [] }) });
  });
  await page.route((url) => /^\/api\/referee\/t\/e2e\/matches\/[^/]+\/(tap|undo)$/.test(url.pathname), async (route: Route) => {
    const action = new URL(route.request().url()).pathname.endsWith('/undo') ? 'undo' : 'tap';
    const requestId = (await route.request().headerValue('x-request-id')) ?? '';
    const body = route.request().postDataJSON() as { seq: number; player?: 'A' | 'B' };
    if (action === 'tap') server.taps += 1;
    else server.undos += 1;
    const stored = server.answers.get(requestId);
    const fault = server.faults.shift();
    const applyNow = fault === undefined || fault.kind === 'hold' || fault.apply !== false;
    if (!stored && applyNow) server.answers.set(requestId, applyOnce(server, action, body));
    if (fault?.kind === 'abort') {
      await route.abort('failed');
      return;
    }
    if (fault?.kind === 'status') {
      if (fault.hold) await fault.hold;
      await route.fulfill({ status: fault.status, contentType: 'application/json', headers: fault.headers, body: JSON.stringify(fault.body ?? {}) });
      return;
    }
    if (fault?.kind === 'hold') await fault.release;
    const answer = server.answers.get(requestId) as { status?: number; body?: unknown } | undefined;
    if (!answer) {
      await route.abort('failed');
      return;
    }
    await route.fulfill({ status: answer.status ?? 200, contentType: 'application/json', body: JSON.stringify(answer.body) });
  });
  return server;
}

async function noOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

const panel = (page: Page) => page.getByRole('button', { name: new RegExp(`^${LONG_NAME}, sety`) });
// The Undo button is named "Späť" (the back link is "Späť na zápasy", so the name is exact).
const undoButton = (page: Page) => page.getByRole('button', { name: 'Späť', exact: true });

test('SCO-005 AC1, AC4: three quick taps count three points in order, targets are at least 44 px, and the long name wraps', async ({ page }) => {
  const server = await stubScoring(page);
  await page.goto('/t/e2e/referee/match/m1');
  await expect(panel(page)).toBeVisible();
  const box = await panel(page).boundingBox();
  // Layout rounds sub-pixels (a 44 px target can measure 43.9999): compare to two decimals.
  expect(Math.round(box!.height * 100) / 100).toBeGreaterThanOrEqual(44);
  expect(Math.round(box!.width * 100) / 100).toBeGreaterThanOrEqual(44);
  await panel(page).click();
  await panel(page).click();
  await panel(page).click();
  await expect(panel(page)).toHaveAccessibleName(/body 3/);
  await expect.poll(() => server.points).toEqual([3, 0]);
  await expect(undoButton(page)).toBeEnabled();
  await noOverflow(page);
});

test('LIV-003 AC1: after a reload the list gives the server\'s score and sequence, and the next tap continues from it', async ({ page }) => {
  const server = await stubScoring(page);
  await page.goto('/t/e2e/referee/match/m1');
  await panel(page).click();
  await panel(page).click();
  await expect(panel(page)).toHaveAccessibleName(/body 2/);
  await page.reload();
  await expect(panel(page)).toContainText('2');
  await panel(page).click();
  await expect(panel(page)).toHaveAccessibleName(/body 3/);
  await expect.poll(() => server.points).toEqual([3, 0]);
});

test('LIV-003 AC3: a lost answer is said to be not confirmed yet, the point is sent again once and counted once', async ({ page }) => {
  const server = await stubScoring(page, [{ kind: 'abort', apply: true }]);
  await page.goto('/t/e2e/referee/match/m1');
  await panel(page).click();
  await expect(page.getByText(/Odpoveď servera neprišla/)).toBeVisible();
  await expect(page.getByText(/Čaká na potvrdenie servera/)).toBeVisible();
  await expect(panel(page)).toHaveAccessibleName(/body 1/);
  // The screen shows a pending point at once; the server state is read once it has answered.
  await expect.poll(() => server.points[0]).toBe(1);
  await expect.poll(() => server.taps).toBe(2);
  await expect.poll(() => server.points).toEqual([1, 0]);
});

test('LIV-003 AC3: a 520 from a gateway is no answer: the point is sent again with the same request id and counted once', async ({ page }) => {
  const server = await stubScoring(page, [{ kind: 'status', status: 520, apply: false }]);
  await page.goto('/t/e2e/referee/match/m1');
  await panel(page).click();
  await expect(page.getByText(/Odpoveď servera neprišla/)).toBeVisible();
  await expect(panel(page)).toHaveAccessibleName(/body 1/);
  await expect.poll(() => server.points[0]).toBe(1);
  await expect.poll(() => server.points).toEqual([1, 0]);
});

test('LIV-003 AC3: a 503 with Retry-After is waited for and the point is sent again, counted once', async ({ page }) => {
  const server = await stubScoring(page, [{ kind: 'status', status: 503, headers: { 'Retry-After': '1' }, apply: false }]);
  await page.goto('/t/e2e/referee/match/m1');
  await panel(page).click();
  await expect(page.getByText(/Odpoveď servera neprišla/)).toBeVisible();
  await expect(panel(page)).toHaveAccessibleName(/body 1/);
  await expect.poll(() => server.points[0]).toBe(1);
  await expect.poll(() => server.points).toEqual([1, 0]);
});

test('LIV-003 AC2: a CONFLICT says the point did not count, and the screen shows the server\'s score', async ({ page }) => {
  const server = await stubScoring(page);
  await page.goto('/t/e2e/referee/match/m1');
  // The list is loaded first; then another tab takes the sequence number 1 without this page refetching.
  await expect(panel(page)).toBeVisible();
  server.lastSeq = 1;
  server.points = [1, 0];
  await panel(page).click();
  await expect(page.getByText(/Posledný bod sa nezapočítal/)).toBeVisible({ timeout: 10_000 });
  await expect(panel(page)).toHaveAccessibleName(/body 1/);
});

test('SCO-004 AC4: a STALE_VERSION says the match changed and the taps did not count', async ({ page }) => {
  await stubScoring(page, [{ kind: 'status', status: 409, body: { code: 'STALE_VERSION', match: { version: 4, bestOf: 3, live: { currentSet: 1, pointsA: 0, pointsB: 0, lastTapSeq: 0 }, games: [] } }, apply: false }]);
  await page.goto('/t/e2e/referee/match/m1');
  await panel(page).click();
  await expect(page.getByText(/Zápas sa medzitým zmenil/)).toBeVisible();
});

test('LIV-003 AC2: an INVALID_STATE stops the panels and says the point could not be entered', async ({ page }) => {
  await stubScoring(page, [{ kind: 'status', status: 409, body: { code: 'INVALID_STATE', match: { version: 3, bestOf: 3, live: { currentSet: 1, pointsA: 0, pointsB: 0, lastTapSeq: 0 }, games: [] } }, apply: false }]);
  await page.goto('/t/e2e/referee/match/m1');
  await panel(page).click();
  await expect(page.getByRole("alert").first()).toContainText("Bod sa nedal zapísať");
  await expect(panel(page)).toBeDisabled();
});

test('SCO-004 AC4: a 401 on a tap shows the session notice; the PIN page comes only after "Rozumiem"', async ({ page }) => {
  await stubScoring(page, [{ kind: 'status', status: 401, body: { code: 'UNAUTHORIZED' }, apply: false }]);
  await page.goto('/t/e2e/referee/match/m1');
  await panel(page).click();
  await expect(page.getByRole("alert").first()).toContainText("Relácia rozhodcu skončila");
  await expect(page).toHaveURL(/\/referee\/match\/m1$/);
  await page.getByRole('button', { name: 'Rozumiem' }).click();
  await expect(page).toHaveURL(/\/referee\/pin$/);
});

test('SCO-004 AC4: MATCH_LOCKED with three taps waiting says three did not count and the panels stop', async ({ page }) => {
  // The first answer waits until the other two taps are queued; then the lock is taken over.
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  const server = await stubScoring(page, [{ kind: 'status', status: 409, body: { code: 'MATCH_LOCKED', match: { version: 3, bestOf: 3, live: { currentSet: 1, pointsA: 0, pointsB: 0, lastTapSeq: 0 }, games: [] } }, apply: false, hold: held }]);
  await page.goto('/t/e2e/referee/match/m1');
  await panel(page).click();
  await panel(page).click();
  await panel(page).click();
  await expect.poll(() => server.taps).toBe(1);
  release();
  await expect(page.getByText(/3 čakajúce body sa nezapočítali/)).toBeVisible({ timeout: 10_000 });
  await expect(panel(page)).toBeDisabled();
  await expect.poll(() => server.taps).toBe(1);
});

test('SCO-003 AC3: opening right after a start shows the loading state, never a stale "not started"', async ({ page }) => {
  await stubScoring(page, [], 800);
  await page.goto('/t/e2e/referee/match/m1');
  await expect(page.getByText('Načítavajú sa zápasy...')).toBeVisible();
  await expect(page.getByText(/Zápas ešte nebol spustený/)).toHaveCount(0);
  await expect(panel(page)).toBeVisible({ timeout: 10_000 });
});

test('SCO-005 AC4: leaving with a tap waiting asks first; "Zostať" stays, "Odísť" leaves', async ({ page }) => {
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => (release = resolve));
  await stubScoring(page, [{ kind: 'hold', release: released }]);
  await page.goto('/t/e2e/referee/match/m1');
  await panel(page).click();
  await page.getByRole('link', { name: /Späť na zápasy/ }).click();
  await expect(page.getByText('Odísť z obrazovky?')).toBeVisible();
  await page.getByRole('button', { name: 'Zostať' }).click();
  await expect(page).toHaveURL(/\/referee\/match\/m1$/);
  await page.getByRole('link', { name: /Späť na zápasy/ }).click();
  await page.getByRole('button', { name: 'Odísť' }).click();
  await expect(page).toHaveURL(/\/referee$/);
  release();
});

test.describe('TV size', () => {
  test.skip(({ viewport }) => (viewport?.width ?? 0) < 900, 'the phone project checks the stacked layout');

  test('SCO-005 AC1, AC4 at TV size: the two panels sit side by side and fill the screen', async ({ page }) => {
    await stubScoring(page);
    await page.goto('/t/e2e/referee/match/m1');
    const a = await panel(page).boundingBox();
    const b = await page.getByRole('button', { name: /^Mária Kováčová, sety/ }).boundingBox();
    expect(a!.y).toBeCloseTo(b!.y, 0);
    expect(b!.x).toBeGreaterThan(a!.x + a!.width - 1);
    expect(a!.height).toBeGreaterThan(400);
    await noOverflow(page);
  });
});

// SCO-005 items 2 and 5 (#1314): the point number fills the card's free height on both layouts; a two-digit score
// shrinks to the card's width; the set strip above the cards is gone. Runs in the phone (390×844) and wide (1920×1080) project.
const otherPanel = (page: Page) => page.getByRole('button', { name: /^Mária Kováčová, sety/ });

async function pointsBox(card: ReturnType<typeof panel>) {
  const cardBox = (await card.boundingBox())!;
  const points = card.locator('.ref-current-points');
  const box = (await points.boundingBox())!;
  const overflow = await points.evaluate((el) => {
    const fit = el.parentElement!;
    return { scroll: fit.scrollWidth - fit.clientWidth, ink: el.scrollWidth - el.clientWidth };
  });
  return { cardBox, box, overflow };
}

test('SCO-005 AC5 (#1314): a one-digit score fills at least 45% of the card height, centred, with no fixed cap', async ({ page }) => {
  const server = await stubScoring(page);
  server.points = [7, 4];
  await page.goto('/t/e2e/referee/match/m1');
  await expect(otherPanel(page)).toHaveAccessibleName(/body 4/);
  for (const card of [panel(page), otherPanel(page)]) {
    const { cardBox, box } = await pointsBox(card);
    expect(box.height / cardBox.height).toBeGreaterThanOrEqual(0.45);
    // Centred across the card's width (within a few pixels of the card's middle).
    expect(Math.abs(box.x + box.width / 2 - (cardBox.x + cardBox.width / 2))).toBeLessThan(cardBox.width * 0.05);
    // No fixed 104 px cap any more on the wide layout.
    if ((page.viewportSize()?.width ?? 0) >= 900) expect(box.height).toBeGreaterThan(104);
  }
  // The sets figure and the captions stay clearly smaller than the points.
  const size = (sel: string) => otherPanel(page).locator(sel).first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  const pointsSize = await size('.ref-current-points');
  expect(await size('.ref-sets-won > b')).toBeLessThan(pointsSize / 2);
  // Captions a step larger than before #1314: SETY was 9 px and BODY 7 px on the phone, both 11 px on the wide layout.
  const wide = (page.viewportSize()?.width ?? 0) >= 900;
  expect(await size('.ref-sets-won > i')).toBeGreaterThan(wide ? 11 : 9);
  expect(await size('.ref-game-points > i')).toBeGreaterThan(wide ? 11 : 7);
  await noOverflow(page);
});

test('SCO-005 AC5 (#1314): two-digit scores (10, 11) fit the card width without clipping', async ({ page }) => {
  const server = await stubScoring(page);
  server.points = [10, 11];
  await page.goto('/t/e2e/referee/match/m1');
  await expect(otherPanel(page)).toHaveAccessibleName(/body 11/);
  for (const card of [panel(page), otherPanel(page)]) {
    const { cardBox, box, overflow } = await pointsBox(card);
    expect(box.x).toBeGreaterThanOrEqual(cardBox.x);
    expect(box.x + box.width).toBeLessThanOrEqual(cardBox.x + cardBox.width);
    expect(overflow.scroll).toBeLessThanOrEqual(0);
    expect(overflow.ink).toBeLessThanOrEqual(0);
    expect(box.height / cardBox.height).toBeGreaterThan(0.2);
  }
  await noOverflow(page);
});

test('SCO-005 AC2 (#1314): no set strip above the cards; the sets won stand on each card, and the serve ball and controls stay', async ({ page }) => {
  await stubScoring(page);
  await page.goto('/t/e2e/referee/match/m1');
  await expect(panel(page)).toBeVisible();
  await expect(page.locator('.ref-game-summary')).toHaveCount(0);
  await expect(page.locator('.ref-game-chip')).toHaveCount(0);
  await expect(page.getByText(/^Set \d+$/)).toHaveCount(0);
  await expect(panel(page).locator('.ref-sets-won')).toHaveText('0SETY');
  await expect(otherPanel(page).locator('.ref-sets-won')).toHaveText('0SETY');
  await expect(panel(page)).toContainText('ŤUKNI NA KARTU A PRIDAJ BOD');
  await expect(page.getByRole('group', { name: new RegExp(LONG_NAME) })).toBeVisible();
  await expect(undoButton(page)).toBeVisible();
});

test('SCO-005 AC4: a finished set takes no more taps and says confirming the set is not here yet', async ({ page }) => {
  const server = await stubScoring(page);
  server.points = [11, 4];
  server.lastSeq = 15;
  await page.goto('/t/e2e/referee/match/m1');
  await expect(page.getByText(/Set je ukončený/)).toBeVisible();
  await expect(panel(page)).toBeDisabled();
  await noOverflow(page);
});

test('SCO-008 AC1: Undo takes back the last point; the screen says so and the server counts one less', async ({ page }) => {
  const server = await stubScoring(page);
  await page.goto('/t/e2e/referee/match/m1');
  await panel(page).click();
  await panel(page).click();
  await expect(panel(page)).toHaveAccessibleName(/body 2/);
  await undoButton(page).click();
  await expect(page.getByText('Posledný krok bol vrátený.')).toBeVisible();
  await expect(panel(page)).toHaveAccessibleName(/body 1/);
  await expect.poll(() => server.points).toEqual([1, 0]);
  await noOverflow(page);
});

test('SCO-008 AC1: while an undo is out the panels and Undo are off and the screen says it waits; then the reply counts', async ({ page }) => {
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => (release = resolve));
  const server = await stubScoring(page);
  await page.goto('/t/e2e/referee/match/m1');
  await panel(page).click();
  await expect(panel(page)).toHaveAccessibleName(/body 1/);
  await expect.poll(() => server.points).toEqual([1, 0]);
  server.faults.push({ kind: 'hold', release: released });
  await undoButton(page).click();
  await expect(page.getByText(/Čaká sa na odpoveď servera na vrátenie kroku/)).toBeVisible();
  await expect(undoButton(page)).toBeDisabled();
  await expect(panel(page)).toBeDisabled();
  release();
  await expect(page.getByText('Posledný krok bol vrátený.')).toBeVisible();
  await expect(panel(page)).toHaveAccessibleName(/body 0/);
});

test('LIV-003 AC3, SCO-008 AC1: a lost undo answer is sent again with the same request id and counted once', async ({ page }) => {
  const server = await stubScoring(page);
  await page.goto('/t/e2e/referee/match/m1');
  await panel(page).click();
  await expect.poll(() => server.points).toEqual([1, 0]);
  server.faults.push({ kind: 'abort', apply: true });
  await undoButton(page).click();
  await expect(page.getByText('Posledný krok bol vrátený.')).toBeVisible({ timeout: 10_000 });
  await expect.poll(() => server.points).toEqual([0, 0]);
  expect(server.undos).toBe(2);
});

test('SCO-008 AC1: Undo is a 44 px target at phone size', async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) >= 900, 'the TV project checks the layout at TV size');
  await stubScoring(page);
  await page.goto('/t/e2e/referee/match/m1');
  const box = await undoButton(page).boundingBox();
  expect(Math.round(box!.height * 100) / 100).toBeGreaterThanOrEqual(44);
  expect(Math.round(box!.width * 100) / 100).toBeGreaterThanOrEqual(44);
});

test('SCO-008 AC1, SCO-005 AC4: with an undo waiting, "Späť na zápasy" asks first and the question names the undo', async ({ page }) => {
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => (release = resolve));
  const server = await stubScoring(page);
  await page.goto('/t/e2e/referee/match/m1');
  await panel(page).click();
  await expect.poll(() => server.points).toEqual([1, 0]);
  server.faults.push({ kind: 'hold', release: released });
  await undoButton(page).click();
  await expect(page.getByText(/Čaká sa na odpoveď servera na vrátenie kroku/)).toBeVisible();
  await page.getByRole('link', { name: /Späť na zápasy/ }).click();
  await expect(page.getByText('Odísť z obrazovky?')).toBeVisible();
  await expect(page.getByText('Vrátenie posledného kroku ešte nepotvrdil server.')).toBeVisible();
  await page.getByRole('button', { name: 'Zostať' }).click();
  await expect(page).toHaveURL(/\/referee\/match\/m1$/);
  release();
  await expect(page.getByText('Posledný krok bol vrátený.')).toBeVisible();
});

test('SCO-008 AC1: Undo at the start says there is nothing to take back, and the screen carries on', async ({ page }) => {
  const server = await stubScoring(page);
  await page.goto('/t/e2e/referee/match/m1');
  await undoButton(page).click();
  await expect(page.getByText('Nie je čo vrátiť.')).toBeVisible();
  await expect(undoButton(page)).toBeEnabled();
  await panel(page).click();
  await expect(panel(page)).toHaveAccessibleName(/body 1/);
  await expect.poll(() => server.points).toEqual([1, 0]);
});

test.describe('SCO-008 AC1 at TV size', () => {
  test.skip(({ viewport }) => (viewport?.width ?? 0) < 900, 'the phone project checks the stacked layout');

  test('SCO-008 AC1 at TV size: Undo sits below the panels on the same screen and takes back a point', async ({ page }) => {
    const server = await stubScoring(page);
    await page.goto('/t/e2e/referee/match/m1');
    await panel(page).click();
    await expect.poll(() => server.points).toEqual([1, 0]);
    await undoButton(page).click();
    await expect(page.getByText('Posledný krok bol vrátený.')).toBeVisible();
    const a = await panel(page).boundingBox();
    const u = await undoButton(page).boundingBox();
    expect(u!.y).toBeGreaterThan(a!.y + a!.height - 1);
    await noOverflow(page);
  });
});
