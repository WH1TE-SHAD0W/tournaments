// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import type { createApp as CreateApp } from '../../../../../server/src/app';
import type { createTestDatabase as CreateTestDatabase } from '../../../../../server/src/lib/test-db';
import { LiveProvider } from '@/lib/live/provider';
import { makeLiveClient } from './live-client';

// SCO-005 AC1, LIV-003 AC1 to AC3 against the real server: the real scoring screen, the real typed list, the real
// tap route, a real Postgres database and a real referee session (PIN sign-in, signed cookie). Only the router is
// replaced, and one answer is lost on purpose: the server applies the tap, the phone never hears about it.

const mockNavigate = vi.fn();
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
const stableT = (key: string, options?: Record<string, unknown>) => (options ? `${key}${JSON.stringify(options)}` : key);
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: stableT }) }));

type Server = Awaited<ReturnType<typeof CreateTestDatabase>>;
let database: Server;
let app: ReturnType<typeof CreateApp>;
let rtl: typeof import('@testing-library/react');
let ScoringScreen: typeof import('../ScoringScreen').ScoringScreen;
let QueryClient: typeof import('@tanstack/react-query').QueryClient;
let QueryClientProvider: typeof import('@tanstack/react-query').QueryClientProvider;
let getDeviceId: () => string;
let matchId = '';
let eq: typeof import('../../../../../server/node_modules/drizzle-orm').eq;
let matchesTable: typeof import('../../../../../server/src/modules/scoring/schema').matches;
let liveTable: typeof import('../../../../../server/src/modules/scoring/live-schema').liveMatchStates;
let cookie = '';
let oldDbUrl: string | undefined;
let loseNextTapAnswer = false;
let lostFirstAnswer = false;
const tapRequestIds: string[] = [];
const fireEvent = new Proxy({}, { get: (_t, k) => (rtl.fireEvent as never)[k] }) as typeof import('@testing-library/react').fireEvent;
const screen = new Proxy({}, { get: (_t, k) => (rtl.screen as never)[k] }) as typeof import('@testing-library/react').screen;

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const live = makeLiveClient(client);
  return rtl.render(
    <QueryClientProvider client={client}>
      <LiveProvider client={live.client}>
        <ScoringScreen matchId={matchId} />
      </LiveProvider>
    </QueryClientProvider>,
  );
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
    const { matches, liveMatchStates } = await import('../../../../../server/src/modules/scoring/schema').then(async (m) => ({
      matches: m.matches,
      liveMatchStates: (await import('../../../../../server/src/modules/scoring/live-schema')).liveMatchStates,
    }));
    database = await createTestDatabase();
    process.env.DATABASE_URL = database.connectionString;
    const t = await getOrCreateTournament(database.db);
    await updateTournamentDetails(database.db, { refereePinHash: await hashPin('1234'), pinVersion: 1 }, 'admin@tournaments.sk');
    await database.db.insert(divisions).values({ id: 'div-a', tournamentId: t.id, name: 'Muži 18-35', stage: 'group_stage' });
    await database.db.insert(groups).values({ id: 'grp-a', divisionId: 'div-a', name: 'Skupina A' });
    await database.db.insert(tables).values({ id: 't1', tournamentId: t.id, label: '1' });
    const ps = await database.db
      .insert(players)
      .values(['Jozef Horváth', 'Mária Kováčová'].map((name, i) => ({ name, age: 30 + i, sex: 'M', phone: '+421 900 000 000', email: `s${i}@example.test`, personalTokenHash: `test-hash-s${i}` })))
      .returning();
    matchId = crypto.randomUUID();
    await database.db.insert(matches).values({
      id: matchId,
      divisionId: 'div-a',
      groupId: 'grp-a',
      round: 1,
      bestOf: 3,
      playerAId: ps[0].id,
      playerBId: ps[1].id,
      tableId: 't1',
      queuePosition: 0,
      status: 'in_play',
      refereeName: 'Dušan Hudák',
      lockDeviceId: getDeviceId(),
      lockExpiry: new Date(Date.now() + 120_000),
    });
    await database.db.insert(liveMatchStates).values({ matchId, currentSet: 1, pointsA: 0, pointsB: 0, lastTapSeq: 0 });
    app = createApp({ db: database.db });
    matchesTable = matches;
    liveTable = liveMatchStates;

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
    // The screen reads the device id from this page's storage, which exists only now: the lock is written with that id.
    await database.db.update(matchesTable).set({ lockDeviceId: getDeviceId() }).where(eq(matchesTable.id, matchId));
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
      const isTap = /\/tap$/.test(url) && (init?.method ?? request?.method) === 'POST';
      if (isTap) tapRequestIds.push(headers.get('X-Request-ID') ?? '');
      const response = await app.request(url, { ...init, method: init?.method ?? request?.method, headers });
      // The server has applied the tap; the answer is lost on the way back, once.
      if (isTap && loseNextTapAnswer) {
        loseNextTapAnswer = false;
        lostFirstAnswer = true;
        throw new TypeError('network lost');
      }
      return response;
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
    mockNavigate.mockClear();
  });

  it('SCO-005 AC1, LIV-003 AC1 to AC3: eleven fast taps count eleven points, one answer is lost and sent again once, and the database has 11:0', async () => {
    const matches = matchesTable;
    const liveMatchStates = liveTable;
    loseNextTapAnswer = true;
    renderScreen();
    const panel = (await screen.findByRole('button', { name: /Jozef Horváth/ })) as HTMLButtonElement;
    for (let i = 0; i < 11; i += 1) fireEvent.click(panel);
    // Confirmed only when the server has answered the last tap: the announcement is written once no tap waits.
    expect(await screen.findByText('score.announce{"a":11,"b":0}', {}, { timeout: 15_000 })).toBeTruthy();
    expect(await screen.findByText('score.set_finished')).toBeTruthy();

    const [live] = await database.db.select().from(liveMatchStates).where(eq(liveMatchStates.matchId, matchId));
    expect(live).toMatchObject({ pointsA: 11, pointsB: 0, lastTapSeq: 11 });
    const [row] = await database.db.select().from(matches).where(eq(matches.id, matchId));
    expect(row.version).toBe(1);
    expect(lostFirstAnswer).toBe(true);
    // Twelve requests went out (11 taps, one of them sent twice with the same id); the server counted each once.
    expect(tapRequestIds).toHaveLength(12);
    expect(new Set(tapRequestIds).size).toBe(11);
    expect(tapRequestIds[0]).toBe(tapRequestIds[1]);
  }, 40_000);
});
