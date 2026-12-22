// @vitest-environment node
// Since #1024 a tournament's id is generated: fixtures read the stored one in the insert.
import { theTournamentId } from '../../../../../server/src/lib/test-tournament';
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import type { createApp as CreateApp } from '../../../../../server/src/app';
import type { createTestDatabase as CreateTestDatabase } from '../../../../../server/src/lib/test-db';
import { LiveProvider } from '@/lib/live/provider';
import { makeLiveClient } from './live-client';

// SCO-005 AC1, LIV-003 AC1 to AC3 against the real server: the real scoring screen, the real typed list, the real
// tap route, a real Postgres database and a real referee session (PIN sign-in, signed cookie). Only the router is
// replaced. Each test builds its own live match. A lost answer is a fault injected at the transport: the server
// applies the tap (or does not), and the phone never hears the answer.

const mockNavigate = vi.fn();
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
  useRouter: () => ({ preloadRoute: async () => undefined, navigate: mockNavigate }),
  useBlocker: () => ({ status: 'idle' }),
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
const stableT = (key: string, options?: Record<string, unknown>) => (options ? `${key}${JSON.stringify(options)}` : key);
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: stableT }) }));

type Server = Awaited<ReturnType<typeof CreateTestDatabase>>;
type Fault = 'pass' | 'apply-then-lose' | 'lose-before-apply';
let database: Server;
let app: ReturnType<typeof CreateApp>;
let rtl: typeof import('@testing-library/react');
let ScoringScreen: typeof import('../ScoringScreen').ScoringScreen;
let QueryClient: typeof import('@tanstack/react-query').QueryClient;
let QueryClientProvider: typeof import('@tanstack/react-query').QueryClientProvider;
let getDeviceId: () => string;
let eq: typeof import('../../../../../server/node_modules/drizzle-orm').eq;
let matchesTable: typeof import('../../../../../server/src/modules/scoring/schema').matches;
let liveTable: typeof import('../../../../../server/src/modules/scoring/live-schema').liveMatchStates;
let gamesTable: typeof import('../../../../../server/src/modules/scoring/schema').games;
let cookie = '';
let oldDbUrl: string | undefined;
let faults: Fault[] = [];
let tapCalls: { matchId: string; requestId: string; seq: number; action: 'tap' | 'undo' | 'confirm' }[] = [];
let playerIds: [string, string] = ['', ''];
const fireEvent = new Proxy({}, { get: (_t, k) => (rtl.fireEvent as never)[k] }) as typeof import('@testing-library/react').fireEvent;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The stored version of a match (the version rises when persistent data changes, VERSION RULE in confirm-set.ts). */
async function versionOf(matchId: string): Promise<number> {
  const [row] = await database.db.select({ version: matchesTable.version }).from(matchesTable).where(eq(matchesTable.id, matchId));
  return row.version;
}

/** A live match (in play, locked by this page's device) with no points yet, on a table of its own. */
async function createLiveMatch(): Promise<string> {
  const id = crypto.randomUUID();
  await database.db.insert(matchesTable).values({
    id,
    divisionId: 'div-a',
    groupId: 'grp-a',
    round: 1,
    bestOf: 3,
    playerAId: playerIds[0],
    playerBId: playerIds[1],
    tableId: 't1',
    queuePosition: 0,
    status: 'in_play',
    refereeName: 'Dušan Hudák',
    lockDeviceId: getDeviceId(),
    lockExpiry: new Date(Date.now() + 600_000),
  });
  await database.db.insert(liveTable).values({ matchId: id, currentSet: 1, pointsA: 0, pointsB: 0, lastTapSeq: 0 });
  return id;
}

async function liveOf(matchId: string) {
  const [row] = await database.db.select().from(liveTable).where(eq(liveTable.matchId, matchId));
  return row;
}

/** One scoring screen in its own container with its own query cache (a tab or a reloaded page). */
function mountScreen(matchId: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const live = makeLiveClient(client);
  const container = document.createElement('div');
  document.body.appendChild(container);
  const view = rtl.render(
    <QueryClientProvider client={client}>
      <LiveProvider client={live.client}>
        <ScoringScreen key={matchId} matchId={matchId} />
      </LiveProvider>
    </QueryClientProvider>,
    { container },
  );
  return { ...view, container, within: (el: HTMLElement = container) => rtl.within(el) };
}

describe('SCO-005, LIV-003: the scoring screen against the real server', () => {
  beforeAll(async () => {
    oldDbUrl = process.env.DATABASE_URL;
    ({ getDeviceId } = await import('@/lib/device'));
    ({ eq } = await import('../../../../../server/node_modules/drizzle-orm'));
    const { createApp } = await import('../../../../../server/src/app');
    const { createTestDatabase } = await import('../../../../../server/src/lib/test-db');
    const { getOrCreateTournament, updateTournamentDetails, hashPin } = await import('../../../../../server/src/modules/tournament/service');
    const { divisions } = await import('../../../../../server/src/modules/divisions/schema');
    const { groups } = await import('../../../../../server/src/modules/divisions/group-schema');
    const { players } = await import('../../../../../server/src/modules/registration/schema');
    const { tables } = await import('../../../../../server/src/modules/tables/schema');
    const scoring = await import('../../../../../server/src/modules/scoring/schema');
    matchesTable = scoring.matches;
    gamesTable = scoring.games;
    liveTable = (await import('../../../../../server/src/modules/scoring/live-schema')).liveMatchStates;
    database = await createTestDatabase();
    process.env.DATABASE_URL = database.connectionString;
    const t = await getOrCreateTournament(database.db);
    await updateTournamentDetails(database.db, { refereePinHash: await hashPin('1234'), pinVersion: 1 }, 'admin@tournaments.sk');
    await database.db.insert(divisions).values({ id: 'div-a', tournamentId: t.id, name: 'Muži 18-35', stage: 'group_stage' });
    await database.db.insert(groups).values({ id: 'grp-a', divisionId: 'div-a', name: 'Skupina A' });
    await database.db.insert(tables).values({ id: 't1', tournamentId: t.id, label: '1' });
    const ps = await database.db
      .insert(players)
      .values(['Jozef Horváth', 'Mária Kováčová'].map((name, i) => ({ tournamentId: theTournamentId, name, age: 30 + i, sex: 'M', phone: '+421 900 000 000', email: `s${i}@example.test`, personalTokenHash: `test-hash-s${i}` })))
      .returning();
    playerIds = [ps[0].id, ps[1].id];
    app = createApp({ db: database.db });

    const signin = await app.request('/api/referee/signin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.9' },
      body: JSON.stringify({ pin: '1234' }),
    });
    expect(signin.status).toBe(200);
    cookie = signin.headers.get('set-cookie')!.split(';')[0];

    const jsdomName: string = 'jsdom';
    const { JSDOM } = (await import(jsdomName)) as { JSDOM: new (html: string, options: object) => { window: Record<string, unknown> } };
    const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/referee', pretendToBeVisual: true });
    for (const name of ['window', 'document', 'navigator', 'localStorage', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'HTMLInputElement', 'HTMLSelectElement', 'HTMLFormElement', 'MutationObserver', 'getComputedStyle']) {
      Object.defineProperty(globalThis, name, { value: dom.window[name], configurable: true, writable: true });
    }
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    // Locks are written with this page's device id (createLiveMatch), which exists only now that the DOM globals are set.
    rtl = await import('@testing-library/react');
    rtl.configure({ asyncUtilTimeout: 15_000 });
    ({ ScoringScreen } = await import('../ScoringScreen'));
    ({ QueryClient, QueryClientProvider } = await import('@tanstack/react-query'));

    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (!url.startsWith('/api/referee')) return new Response('{}', { status: 404 });
      // The typed client passes its headers on a Request object, plain calls in init: both are read.
      const request = input instanceof Request ? input : undefined;
      const headers = new Headers(request?.headers);
      new Headers(init?.headers).forEach((value, key) => headers.set(key, value));
      if (cookie) headers.set('cookie', cookie);
      const method = init?.method ?? request?.method ?? 'GET';
      const tap = /\/matches\/([^/]+)\/(tap|undo|confirm-set)$/.exec(url);
      if (tap && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { seq: number };
        tapCalls.push({ matchId: tap[1], requestId: headers.get('X-Request-ID') ?? '', seq: body.seq, action: tap[2] === 'confirm-set' ? 'confirm' : (tap[2] as 'tap' | 'undo') });
        const fault = faults.shift() ?? 'pass';
        if (fault === 'lose-before-apply') throw new TypeError('network lost');
        const response = await app.request(url, { ...init, method, headers });
        if (fault === 'apply-then-lose') throw new TypeError('network lost');
        return response;
      }
      return app.request(url, { ...init, method, headers });
    });
  }, 60_000);

  afterAll(async () => {
    vi.unstubAllGlobals();
    if (oldDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = oldDbUrl;
    await database.cleanup();
  });

  afterEach(() => {
    rtl.cleanup();
    document.body.innerHTML = '';
    faults = [];
    tapCalls = [];
    mockNavigate.mockClear();
  });

  it('SCO-005 AC1, LIV-003 AC1 to AC3: eleven fast taps count eleven points, one answer is lost and sent again once, and the database has 11:0', async () => {
    const matchId = await createLiveMatch();
    faults = ['apply-then-lose'];
    const screen_ = mountScreen(matchId);
    const panel = (await screen_.findByRole('button', { name: /panel_label.*Jozef Horváth/ })) as HTMLButtonElement;
    for (let i = 0; i < 11; i += 1) fireEvent.click(panel);
    // Confirmed only when the server has answered the last tap: the announcement is written once no tap waits.
    expect(await screen_.findByText('score.announce{"a":11,"b":0}', {}, { timeout: 15_000 })).toBeTruthy();
    expect(await screen_.findByText('score.set_finished')).toBeTruthy();
    expect(await liveOf(matchId)).toMatchObject({ pointsA: 11, pointsB: 0, lastTapSeq: 11 });
    const mine = tapCalls.filter((c) => c.matchId === matchId);
    // Twelve requests went out (11 taps, one sent twice with the same id); the server counted each tap once.
    expect(mine).toHaveLength(12);
    expect(new Set(mine.map((c) => c.requestId)).size).toBe(11);
    expect(mine[0].requestId).toBe(mine[1].requestId);
  }, 40_000);

  it('LIV-003 AC3: a reload with a tap in flight that the server applied: the new page shows the point as counted by the server, sends nothing more, and the database has 1:0', async () => {
    const matchId = await createLiveMatch();
    faults = ['apply-then-lose'];
    const first = mountScreen(matchId);
    fireEvent.click(await first.findByRole('button', { name: /panel_label.*Jozef Horváth/ }));
    await waitForCalls(matchId, 1);
    first.unmount(); // the page is reloaded before the retry
    await sleep(1200);
    const second = mountScreen(matchId);
    expect(await second.findByRole("button", { name: /Jozef Horváth.*"points":1/ })).toBeTruthy();
    expect(second.container.textContent).not.toContain('score.lost');
    expect(second.container.textContent).not.toContain('score.conflict');
    await sleep(800);
    expect(tapCalls.filter((c) => c.matchId === matchId)).toHaveLength(1);
    expect(await liveOf(matchId)).toMatchObject({ pointsA: 1, lastTapSeq: 1 });
  }, 30_000);

  it('SCO-013 AC1, LIV-003 AC3: a reload with a tap in flight that the server never applied: the new page shows the tap pending, replays it with the same id once, and the database has 1:0', async () => {
    const matchId = await createLiveMatch();
    faults = ['lose-before-apply'];
    const first = mountScreen(matchId);
    fireEvent.click(await first.findByRole('button', { name: /panel_label.*Jozef Horváth/ }));
    await waitForCalls(matchId, 1);
    first.unmount();
    // The tap is stored on this device, so the reloaded page shows it as waiting, not as counted (SCO-013 AC1).
    const second = mountScreen(matchId);
    expect(await second.findByText('score.not_synced')).toBeTruthy();
    expect(await second.findByText('score.pending{"count":1}')).toBeTruthy();
    // The replay goes out with the same request id and sequence number, and the server applies it once.
    await waitForLive(matchId, { pointsA: 1, lastTapSeq: 1 });
    expect(second.container.textContent).not.toContain('score.conflict');
    const mine = tapCalls.filter((c) => c.matchId === matchId);
    expect(mine).toHaveLength(2);
    expect(mine[1]).toMatchObject({ requestId: mine[0].requestId, seq: 1 });
    expect(await second.findByRole('button', { name: /Jozef Horváth.*"points":1/ })).toBeTruthy();
  }, 30_000);

  it('LIV-003 AC2: two tabs on one device: the second tab\'s stale tap is refused, and it shows the server\'s score and says the tap did not count', async () => {
    const matchId = await createLiveMatch();
    const tabOne = mountScreen(matchId);
    const tabTwo = mountScreen(matchId);
    const panelOne = (await tabOne.findByRole('button', { name: /panel_label.*Jozef Horváth/ })) as HTMLButtonElement;
    const panelTwo = (await tabTwo.findByRole('button', { name: /panel_label.*Jozef Horváth/ })) as HTMLButtonElement;
    fireEvent.click(panelOne);
    fireEvent.click(panelOne);
    expect(await tabOne.findByText('score.announce{"a":2,"b":0}', {}, { timeout: 10_000 })).toBeTruthy();
    expect(await liveOf(matchId)).toMatchObject({ pointsA: 2, lastTapSeq: 2 });
    // Tab two still believes the last sequence number is 0: its tap is seq 1 and the server is at 2.
    fireEvent.click(panelTwo);
    expect(await tabTwo.findByText('score.conflict_lost', {}, { timeout: 10_000 })).toBeTruthy();
    expect(tabTwo.container.textContent).not.toContain('score.conflict_counted');
    expect(await tabTwo.findByRole("button", { name: /Jozef Horváth.*"points":2/ })).toBeTruthy();
    expect(await liveOf(matchId)).toMatchObject({ pointsA: 2, pointsB: 0, lastTapSeq: 2 });
  }, 40_000);
  it('SCO-008 AC1, LIV-003 AC1: an undo takes back one point on the real server; the database has one point less and the version is unchanged', async () => {
    const matchId = await createLiveMatch();
    const versionBefore = await versionOf(matchId);
    const screen_ = mountScreen(matchId);
    const panel = (await screen_.findByRole('button', { name: /panel_label.*Jozef Horváth/ })) as HTMLButtonElement;
    fireEvent.click(panel);
    fireEvent.click(panel);
    expect(await screen_.findByText('score.announce{"a":2,"b":0}', {}, { timeout: 10_000 })).toBeTruthy();
    fireEvent.click(await screen_.findByRole('button', { name: 'score.undo' }));
    expect(await screen_.findByText('score.announce{"a":1,"b":0}', {}, { timeout: 10_000 })).toBeTruthy();
    expect(screen_.container.textContent).toContain('score.undo_done');
    expect(await liveOf(matchId)).toMatchObject({ pointsA: 1, pointsB: 0, lastTapSeq: 3 });
    expect(await versionOf(matchId)).toBe(versionBefore);
    expect(tapCalls.filter((c) => c.matchId === matchId && c.action === 'undo')).toHaveLength(1);
  }, 30_000);

  it('SCO-008 AC1, SCO-006 AC2: an undo that reopens a confirmed set raises the version; the undo of a point and the next tap carry that version', async () => {
    const matchId = await createLiveMatch();
    const versionBefore = await versionOf(matchId);
    const first = mountScreen(matchId);
    const panel = (await first.findByRole('button', { name: /panel_label.*Jozef Horváth/ })) as HTMLButtonElement;
    for (let i = 0; i < 11; i += 1) fireEvent.click(panel);
    expect(await first.findByText('score.announce{"a":11,"b":0}', {}, { timeout: 15_000 })).toBeTruthy();
    first.unmount();
    // The set is confirmed by the server (the confirm screen is not built yet): the stored version rises by one.
    const confirm = await fetch(`/api/referee/matches/${matchId}/confirm-set`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Request-ID': crypto.randomUUID() },
      body: JSON.stringify({ version: versionBefore, seq: 12, deviceId: getDeviceId() }),
    });
    expect(confirm.status).toBe(200);
    expect(await versionOf(matchId)).toBe(versionBefore + 1);

    // A new page reads the confirmed score from the list: one set won, the second set open.
    const second = mountScreen(matchId);
    fireEvent.click(await second.findByRole('button', { name: 'score.undo' }));
    expect(await second.findByRole('button', { name: 'score.panel_label{"name":"Jozef Horváth","sets":0,"points":11}' }, { timeout: 15_000 })).toBeTruthy();
    expect(await versionOf(matchId)).toBe(versionBefore + 2);
    expect(await liveOf(matchId)).toMatchObject({ currentSet: 1, pointsA: 11, pointsB: 0, lastTapSeq: 13 });

    // The reopened set is finished (11:0), so a tap waits: one point undone first, then the tap carries the raised version.
    fireEvent.click(await second.findByRole('button', { name: 'score.undo' }));
    expect(await second.findByText('score.announce{"a":10,"b":0}', {}, { timeout: 15_000 })).toBeTruthy();
    fireEvent.click(await second.findByRole('button', { name: /panel_label.*Jozef Horváth/ }));
    expect(await second.findByText('score.announce{"a":11,"b":0}', {}, { timeout: 15_000 })).toBeTruthy();
    expect(await liveOf(matchId)).toMatchObject({ pointsA: 11, lastTapSeq: 15 });
    expect(await versionOf(matchId)).toBe(versionBefore + 2);
    const tapSent = tapCalls.filter((c) => c.matchId === matchId && c.action === 'tap').pop();
    expect(tapSent?.seq).toBe(15);
  }, 60_000);

  it('LIV-003 AC3, SCO-008 AC1: a lost undo answer is sent again with the same id and seq, and the point is taken back once', async () => {
    const matchId = await createLiveMatch();
    const screen_ = mountScreen(matchId);
    const panel = (await screen_.findByRole('button', { name: /panel_label.*Jozef Horváth/ })) as HTMLButtonElement;
    fireEvent.click(panel);
    fireEvent.click(panel);
    expect(await screen_.findByText('score.announce{"a":2,"b":0}', {}, { timeout: 10_000 })).toBeTruthy();
    faults = ['apply-then-lose'];
    fireEvent.click(await screen_.findByRole('button', { name: 'score.undo' }));
    expect(await screen_.findByText('score.announce{"a":1,"b":0}', {}, { timeout: 15_000 })).toBeTruthy();
    expect(await liveOf(matchId)).toMatchObject({ pointsA: 1, lastTapSeq: 3 });
    const undos = tapCalls.filter((c) => c.matchId === matchId && c.action === 'undo');
    expect(undos).toHaveLength(2);
    expect(undos[0].requestId).toBe(undos[1].requestId);
    expect(undos.map((c) => c.seq)).toEqual([3, 3]);
  }, 40_000);

  it('SCO-008 AC1: an undo with no point says there is nothing to take back, and the database is unchanged', async () => {
    const matchId = await createLiveMatch();
    const screen_ = mountScreen(matchId);
    fireEvent.click(await screen_.findByRole('button', { name: 'score.undo' }));
    expect(await screen_.findByText('score.undo_nothing', {}, { timeout: 10_000 })).toBeTruthy();
    expect(await liveOf(matchId)).toMatchObject({ pointsA: 0, pointsB: 0, lastTapSeq: 0 });
  }, 30_000);

  it('SCO-006 AC1, AC2, SCO-005 AC2: a finished set asks by itself; Confirm stores it on the real server and opens set 2 at 0:0 with the raised version', async () => {
    const matchId = await createLiveMatch();
    const versionBefore = await versionOf(matchId);
    const screen_ = mountScreen(matchId);
    const panel = (await screen_.findByRole('button', { name: /panel_label.*Jozef Horváth/ })) as HTMLButtonElement;
    for (let i = 0; i < 11; i += 1) fireEvent.click(panel);
    expect(await screen_.findByRole('dialog', {}, { timeout: 15_000 })).toBeTruthy();
    const confirm = screen_.getByRole('button', { name: 'score.confirm_set' }) as HTMLButtonElement;
    await rtl.waitFor(() => expect(confirm.disabled).toBe(false));
    fireEvent.click(confirm);
    expect(await screen_.findByRole('button', { name: 'score.panel_label{"name":"Jozef Horváth","sets":1,"points":0}' }, { timeout: 15_000 })).toBeTruthy();
    expect(screen_.queryByRole('dialog')).toBeNull();
    expect(await liveOf(matchId)).toMatchObject({ currentSet: 2, pointsA: 0, pointsB: 0, lastTapSeq: 12 });
    const games = await database.db.select().from(gamesTable).where(eq(gamesTable.matchId, matchId));
    expect(games.find((g) => g.index === 1)).toMatchObject({ pointsA: 11, pointsB: 0 });
    expect(games.find((g) => g.index === 1)?.endedAt).not.toBeNull();
    expect(await versionOf(matchId)).toBe(versionBefore + 1);
    expect(tapCalls.filter((c) => c.matchId === matchId && c.action === 'confirm')).toHaveLength(1);
  }, 40_000);

  it('SCO-006 AC2, SCO-007 AC1: the set that wins the match is stored, opens no next set and the screen says the match is won', async () => {
    const matchId = await createLiveMatch();
    const screen_ = mountScreen(matchId);
    const panel = (await screen_.findByRole('button', { name: /panel_label.*Jozef Horváth/ })) as HTMLButtonElement;
    for (let set = 0; set < 2; set += 1) {
      await rtl.waitFor(() => expect(panel.disabled).toBe(false));
      for (let i = 0; i < 11; i += 1) fireEvent.click(panel);
      const confirm = (await screen_.findByRole('button', { name: 'score.confirm_set' }, { timeout: 15_000 })) as HTMLButtonElement;
      await rtl.waitFor(() => expect(confirm.disabled).toBe(false));
      fireEvent.click(confirm);
      // The dialog closes when the server has stored the set; the match-won line can show before that, from the point.
      await rtl.waitFor(() => expect(screen_.queryByRole('dialog', { name: 'score.confirm_title' })).toBeNull(), { timeout: 15_000 });
      if (set === 0) await screen_.findByRole('button', { name: 'score.panel_label{"name":"Jozef Horváth","sets":1,"points":0}' }, { timeout: 15_000 });
      else await screen_.findByText('score.match_won', {}, { timeout: 15_000 });
    }
    // SCO-007 AC1: the stored won match asks the result (the finish question), and no set question is open.
    expect(await screen_.findByRole('dialog', { name: 'score.finish_title' }, { timeout: 15_000 })).toBeTruthy();
    const games = await database.db.select().from(gamesTable).where(eq(gamesTable.matchId, matchId));
    expect(games.map((g) => g.index).sort()).toEqual([1, 2]);
    expect(await liveOf(matchId)).toMatchObject({ currentSet: 2, pointsA: 11, pointsB: 0 });
  }, 60_000);

  it('SCO-008 AC1, SCO-006 AC1: undo after a confirmed set reopens it on the real server, and the question asks the set again', async () => {
    const matchId = await createLiveMatch();
    const screen_ = mountScreen(matchId);
    const panel = (await screen_.findByRole('button', { name: /panel_label.*Jozef Horváth/ })) as HTMLButtonElement;
    for (let i = 0; i < 11; i += 1) fireEvent.click(panel);
    const confirm = (await screen_.findByRole('button', { name: 'score.confirm_set' }, { timeout: 15_000 })) as HTMLButtonElement;
    await rtl.waitFor(() => expect(confirm.disabled).toBe(false));
    fireEvent.click(confirm);
    expect(await screen_.findByRole('button', { name: 'score.panel_label{"name":"Jozef Horváth","sets":1,"points":0}' }, { timeout: 15_000 })).toBeTruthy();
    fireEvent.click(await screen_.findByRole('button', { name: 'score.undo' }));
    expect(await screen_.findByRole('dialog', {}, { timeout: 15_000 })).toBeTruthy();
    expect(screen_.getByText('score.confirm_text{"set":1}')).toBeTruthy();
    expect(await liveOf(matchId)).toMatchObject({ currentSet: 1, pointsA: 11, pointsB: 0 });
    const games = await database.db.select().from(gamesTable).where(eq(gamesTable.matchId, matchId));
    expect(games.find((g) => g.index === 1)?.endedAt).toBeNull();
    expect(games.find((g) => g.index === 2)).toBeUndefined();
  }, 40_000);

  it('LIV-003 AC3, SCO-006 AC2: a lost confirm answer that the server applied is sent again with the same id; the set is stored once and the screen shows set 2', async () => {
    const matchId = await createLiveMatch();
    const versionBefore = await versionOf(matchId);
    faults = [...Array.from({ length: 11 }, () => 'pass' as Fault), 'apply-then-lose'];
    const screen_ = mountScreen(matchId);
    const panel = (await screen_.findByRole('button', { name: /panel_label.*Jozef Horváth/ })) as HTMLButtonElement;
    for (let i = 0; i < 11; i += 1) fireEvent.click(panel);
    const confirm = (await screen_.findByRole('button', { name: 'score.confirm_set' }, { timeout: 15_000 })) as HTMLButtonElement;
    await rtl.waitFor(() => expect(confirm.disabled).toBe(false));
    fireEvent.click(confirm);
    expect(await screen_.findByRole('button', { name: 'score.panel_label{"name":"Jozef Horváth","sets":1,"points":0}' }, { timeout: 15_000 })).toBeTruthy();
    const sent = tapCalls.filter((c) => c.matchId === matchId && c.action === 'confirm');
    expect(sent).toHaveLength(2);
    expect(sent[0].requestId).toBe(sent[1].requestId);
    expect(sent[0].seq).toBe(sent[1].seq);
    const games = await database.db.select().from(gamesTable).where(eq(gamesTable.matchId, matchId));
    expect(games.filter((g) => g.index === 1)).toHaveLength(1);
    expect(await versionOf(matchId)).toBe(versionBefore + 1);
  }, 40_000);
});

/** Waits until the database row of the live match has the given points and sequence number. */
async function waitForLive(matchId: string, expected: { pointsA: number; lastTapSeq: number }) {
  for (let i = 0; i < 200; i += 1) {
    const row = await liveOf(matchId);
    if (row.pointsA === expected.pointsA && row.lastTapSeq === expected.lastTapSeq) return;
    await sleep(25);
  }
  throw new Error(`expected the live match at ${expected.pointsA} with seq ${expected.lastTapSeq}`);
}

/** Waits until the screen has sent `count` taps for the match (the fake transport records each request). */
async function waitForCalls(matchId: string, count: number) {
  for (let i = 0; i < 200; i += 1) {
    if (tapCalls.filter((c) => c.matchId === matchId).length >= count) return;
    await sleep(25);
  }
  throw new Error(`expected ${count} tap requests for the match`);
}
