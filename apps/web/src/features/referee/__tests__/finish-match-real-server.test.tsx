// @vitest-environment node
// Since #1024 a tournament's id is generated: fixtures read the stored one in the insert.
import { theTournamentId } from '../../../../../server/src/lib/test-tournament';
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import type { createApp as CreateApp } from '../../../../../server/src/app';
import type { createTestDatabase as CreateTestDatabase } from '../../../../../server/src/lib/test-db';
import { LiveProvider } from '@/lib/live/provider';
import { makeLiveClient } from './live-client';

// SCO-007 AC1 to AC3 against the real server: a whole best-of-3 match, played on the real scoring screen (taps, the set
// confirms), finished with the real finish route, then the real list (no longer in play, with the notice once). A real
// Postgres database and a real referee session (PIN sign-in, signed cookie). Only the router is replaced.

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
let database: Server;
let app: ReturnType<typeof CreateApp>;
let rtl: typeof import('@testing-library/react');
let ScoringScreen: typeof import('../ScoringScreen').ScoringScreen;
let RefereeMatchList: typeof import('../MatchList').RefereeMatchList;
let QueryClient: typeof import('@tanstack/react-query').QueryClient;
let QueryClientProvider: typeof import('@tanstack/react-query').QueryClientProvider;
let getDeviceId: () => string;
let eq: typeof import('../../../../../server/node_modules/drizzle-orm').eq;
let matchesTable: typeof import('../../../../../server/src/modules/scoring/schema').matches;
let liveTable: typeof import('../../../../../server/src/modules/scoring/live-schema').liveMatchStates;
let peekStoredResult: typeof import('../finish-notice').peekStoredResult;
let cookie = '';
let oldDbUrl: string | undefined;
let playerIds: [string, string] = ['', ''];
const fireEvent = new Proxy({}, { get: (_t, k) => (rtl.fireEvent as never)[k] }) as typeof import('@testing-library/react').fireEvent;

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
  return { ...view, container };
}

function mountList() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const live = makeLiveClient(client);
  const container = document.createElement('div');
  document.body.appendChild(container);
  return rtl.render(
    <QueryClientProvider client={client}>
      <LiveProvider client={live.client}>
        <RefereeMatchList />
      </LiveProvider>
    </QueryClientProvider>,
    { container },
  );
}

describe('SCO-007 AC1 to AC3: a whole match from the scoring screen to the list, on the real server', () => {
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
    matchesTable = (await import('../../../../../server/src/modules/scoring/schema')).matches;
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
      .values(['Jozef Horváth', 'Mária Kováčová'].map((name, i) => ({ tournamentId: theTournamentId, name, age: 30 + i, sex: 'M', phone: '+421 900 000 000', email: `f${i}@example.test`, personalTokenHash: `test-hash-f${i}` })))
      .returning();
    playerIds = [ps[0].id, ps[1].id];
    app = createApp({ db: database.db });

    const signin = await app.request('/api/referee/signin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.11' },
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
    rtl = await import('@testing-library/react');
    rtl.configure({ asyncUtilTimeout: 15_000 });
    ({ ScoringScreen } = await import('../ScoringScreen'));
    ({ RefereeMatchList } = await import('../MatchList'));
    ({ peekStoredResult } = await import('../finish-notice'));
    ({ QueryClient, QueryClientProvider } = await import('@tanstack/react-query'));

    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (!url.startsWith('/api/referee')) return new Response('{}', { status: 404 });
      const request = input instanceof Request ? input : undefined;
      const headers = new Headers(request?.headers);
      new Headers(init?.headers).forEach((value, key) => headers.set(key, value));
      if (cookie) headers.set('cookie', cookie);
      const method = init?.method ?? request?.method ?? 'GET';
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
    mockNavigate.mockClear();
  });

  it('SCO-007 AC1, AC2, AC3: a best-of-3 match is finished from the question, stored as completed, and the list no longer shows it, with its notice once', async () => {
    const matchId = await createLiveMatch();
    const screen_ = mountScreen(matchId);
    const panel = (await screen_.findByRole('button', { name: /panel_label.*Jozef Horváth/ })) as HTMLButtonElement;
    for (let set = 0; set < 2; set += 1) {
      await rtl.waitFor(() => expect(panel.disabled).toBe(false));
      for (let i = 0; i < 11; i += 1) fireEvent.click(panel);
      const confirm = (await screen_.findByRole('button', { name: 'score.confirm_set' }, { timeout: 15_000 })) as HTMLButtonElement;
      await rtl.waitFor(() => expect(confirm.disabled).toBe(false));
      fireEvent.click(confirm);
      await rtl.waitFor(() => expect(screen_.queryByRole('dialog', { name: 'score.confirm_title' })).toBeNull(), { timeout: 15_000 });
    }
    // SCO-007 AC1: the won match asks the result; the question is the one the referee confirms.
    const dialog = await screen_.findByRole('dialog', { name: 'score.finish_title' }, { timeout: 15_000 });
    expect(rtl.within(dialog).getByText('score.finish_sets{"a":2,"b":0}')).toBeTruthy();
    // SCO-007 AC1: every finished set with its points, from the real list (each set was 11:0).
    expect(rtl.within(dialog).getByText('score.finish_set_points{"set":1,"a":11,"b":0}')).toBeTruthy();
    expect(rtl.within(dialog).getByText('score.finish_set_points{"set":2,"a":11,"b":0}')).toBeTruthy();
    const confirmFinish = (await screen_.findByRole('button', { name: 'score.finish_confirm' }, { timeout: 15_000 })) as HTMLButtonElement;
    await rtl.waitFor(() => expect(confirmFinish.disabled).toBe(false));
    fireEvent.click(confirmFinish);

    // AC3: the answer is the stored result, and the screen goes back to the list.
    await rtl.waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/referee', params: { tournamentId: '' }, ignoreBlocker: true }), { timeout: 15_000 });
    // AC2 (checked for the finish in the database): the match is completed with the winner, and its live row is gone.
    const [row] = await database.db.select().from(matchesTable).where(eq(matchesTable.id, matchId));
    expect(row).toMatchObject({ status: 'completed', winnerId: playerIds[0] });
    expect(await database.db.select().from(liveTable).where(eq(liveTable.matchId, matchId))).toHaveLength(0);

    // The real list: the match is not in play any more, and the notice is shown once.
    screen_.unmount();
    rtl.cleanup();
    const list = await app.request('/api/referee/matches', { headers: { cookie } });
    const body = (await list.json()) as { tables: { matches: { id: string }[] }[]; rest: { id: string }[] };
    const ids = [...body.tables.flatMap((tb) => tb.matches.map((m) => m.id)), ...body.rest.map((m) => m.id)];
    expect(ids).not.toContain(matchId);
    expect(peekStoredResult()).toBe(true);
    const listScreen = mountList();
    expect(await listScreen.findByText('list.finish_stored', {}, { timeout: 15_000 })).toBeTruthy();
    expect(peekStoredResult()).toBe(false);
    expect(listScreen.queryByText('list.own_label')).toBeNull();
  }, 90_000);
});
