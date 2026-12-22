// @vitest-environment node
// Since #1024 a tournament's id is generated: fixtures read the stored one in the insert.
import { theTournamentId } from '../../../../../server/src/lib/test-tournament';
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import type { createApp as CreateApp } from '../../../../../server/src/app';
import type { createTestDatabase as CreateTestDatabase } from '../../../../../server/src/lib/test-db';
import { LiveProvider } from '@/lib/live/provider';
import { makeLiveClient } from './live-client';

// The real match list and start sheet, the real typed client, the real server (createApp), a real Postgres database
// and a real referee session (PIN sign-in, signed cookie). Only the router is replaced.

const mockNavigate = vi.fn();
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
  useRouter: () => ({ preloadRoute: async () => undefined, navigate: mockNavigate }),
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
const stableT = (key: string, options?: Record<string, unknown>) => (options ? `${key}${JSON.stringify(options)}` : key);
const translation = { t: stableT };
vi.mock('react-i18next', () => ({ useTranslation: () => translation }));

type Server = Awaited<ReturnType<typeof CreateTestDatabase>>;
let database: Server;
let app: ReturnType<typeof CreateApp>;
let rtl: typeof import('@testing-library/react');
let RefereeMatchList: typeof import('../MatchList').RefereeMatchList;
let QueryClient: typeof import('@tanstack/react-query').QueryClient;
let QueryClientProvider: typeof import('@tanstack/react-query').QueryClientProvider;
let getDeviceId: () => string;
let matchesTable: typeof import('../../../../../server/src/modules/scoring/schema').matches;
let eq: typeof import('../../../../../server/node_modules/drizzle-orm').eq;
let ids = { called: '', queued: '', other: '' };
let cookie = '';
let oldDbUrl: string | undefined;
const fireEvent = new Proxy({}, { get: (_t, k) => (rtl.fireEvent as never)[k] }) as typeof import('@testing-library/react').fireEvent;
const screen = new Proxy({}, { get: (_t, k) => (rtl.screen as never)[k] }) as typeof import('@testing-library/react').screen;
const waitFor: typeof import('@testing-library/react').waitFor = (...a) => rtl.waitFor(...a);

function renderList() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const live = makeLiveClient(client);
  return rtl.render(<QueryClientProvider client={client}><LiveProvider client={live.client}><RefereeMatchList /></LiveProvider></QueryClientProvider>);
}

async function startFromSheet(name: string, firstServerName: string) {
  fireEvent.change(screen.getByLabelText('start.name_label'), { target: { value: name } });
  fireEvent.click(rtl.within(screen.getByRole('group')).getByText(firstServerName));
  fireEvent.click(screen.getByText('start.button'));
}

describe('SCO-002, SCO-003: the match list against the real server', () => {
  beforeAll(async () => {
    oldDbUrl = process.env.DATABASE_URL;
    ({ eq } = await import('../../../../../server/node_modules/drizzle-orm'));
    const { createApp } = await import('../../../../../server/src/app');
    const { createTestDatabase } = await import('../../../../../server/src/lib/test-db');
    const { getOrCreateTournament, updateTournamentDetails, hashPin } = await import('../../../../../server/src/modules/tournament/service');
    const { divisions } = await import('../../../../../server/src/modules/divisions/schema');
    const { groups } = await import('../../../../../server/src/modules/divisions/group-schema');
    const { players } = await import('../../../../../server/src/modules/registration/schema');
    const { tables } = await import('../../../../../server/src/modules/tables/schema');
    ({ matches: matchesTable } = await import('../../../../../server/src/modules/scoring/schema'));
    database = await createTestDatabase();
    process.env.DATABASE_URL = database.connectionString;
    const t = await getOrCreateTournament(database.db);
    await updateTournamentDetails(database.db, { refereePinHash: await hashPin('1234'), pinVersion: 1 }, 'admin@tournaments.sk');
    await database.db.insert(divisions).values({ id: 'div-a', tournamentId: t.id, name: 'Muži 18-35', stage: 'group_stage' });
    await database.db.insert(groups).values({ id: 'grp-a', divisionId: 'div-a', name: 'Skupina A' });
    await database.db.insert(tables).values([
      { id: 't1', tournamentId: t.id, label: '1' },
      { id: 't2', tournamentId: t.id, label: '2' },
    ]);
    const names = ['Jozef Horváth', 'Mária Kováčová', 'Peter Novák', 'Lucia Szabová', 'Martin Tóth', 'Zuzana Balážová'];
    const ps = await database.db
      .insert(players)
      .values(names.map((name, i) => ({ tournamentId: theTournamentId, name, age: 20 + i, sex: 'M', phone: '+421 900 000 000', email: `p${i}@example.test`, personalTokenHash: `test-hash-${i}` })))
      .returning();
    const [p0, p1, p2, p3, p4, p5] = ps.map((p) => p.id);
    const M = { called: crypto.randomUUID(), queued: crypto.randomUUID(), other: crypto.randomUUID() };
    ids = M;
    const base = { divisionId: 'div-a', groupId: 'grp-a', round: 1, bestOf: 3 };
    await database.db.insert(matchesTable).values([
      { ...base, id: M.called, playerAId: p0, playerBId: p1, tableId: 't1', queuePosition: 0, status: 'called' },
      { ...base, id: M.queued, playerAId: p2, playerBId: p3, tableId: 't1', queuePosition: 1, status: 'scheduled' },
      { ...base, id: M.other, playerAId: p4, playerBId: p5, tableId: 't2', queuePosition: 0, status: 'called' },
    ]);
    app = createApp({ db: database.db });

    // A real referee session: sign in with the PIN and keep the signed cookie.
    const signin = await app.request('/api/referee/signin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.7' },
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
    ({ RefereeMatchList } = await import('../MatchList'));
    ({ QueryClient, QueryClientProvider } = await import('@tanstack/react-query'));
    ({ getDeviceId } = await import('@/lib/device'));

    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (!url.startsWith('/api/referee')) return new Response('{}', { status: 404 });
      const headers = new Headers(init?.headers);
      if (cookie) headers.set('cookie', cookie);
      return app.request(url, { ...init, headers });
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

  it('SCO-002 AC2: the real list is grouped by table with each table\'s called match first, and shows names only', async () => {
    renderList();
    await screen.findByText(/Jozef Horváth/);
    const sections = screen.getAllByRole('region');
    expect(sections).toHaveLength(2);
    const firstTable = rtl.within(sections[0]).getAllByRole('button').map((b) => b.textContent ?? '');
    expect(firstTable[0]).toContain('Jozef Horváth');
    expect(firstTable[1]).toContain('Peter Novák');
    expect(sections[1].textContent).toContain('Martin Tóth');
    expect(document.body.textContent).not.toMatch(/example\.test|\+421|20|21/);
  }, 30_000);

  it('SCO-003 AC2, AC3: starting a match stores the typed name and locks it to this device, then opens it', async () => {
    renderList();
    fireEvent.click((await screen.findByText(/Jozef Horváth/)).closest('button')!);
    await screen.findByRole('dialog');
    await startFromSheet('Dušan Hudák', 'Mária Kováčová');
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/referee/match/$id', params: { tournamentId: '', id: ids.called } }));
    const [row] = await database.db.select().from(matchesTable).where(eq(matchesTable.id, ids.called));
    expect(row.status).toBe('in_play');
    expect(row.refereeName).toBe('Dušan Hudák');
    expect(row.lockDeviceId).toBe(getDeviceId());
  }, 30_000);

  it('SCO-002 AC1: the match this device started is on top and opens directly', async () => {
    renderList();
    const open = await screen.findByText('list.own_open');
    fireEvent.click(open.closest('button')!);
    expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/referee/match/$id', params: { tournamentId: '', id: ids.called } });
    expect(screen.queryByRole('dialog')).toBeNull();
  }, 30_000);

  it('SCO-002 AC3: a match another device holds shows as live with that referee\'s name and cannot be started', async () => {
    await database.db.update(matchesTable).set({ status: 'in_play', refereeName: 'Eva Mrázová', lockDeviceId: 'other-device-not-real', lockExpiry: new Date(Date.now() + 60_000), version: 2 }).where(eq(matchesTable.id, ids.other));
    renderList();
    const row = (await screen.findByText(/list\.live_referee\{"name":"Eva Mrázová"\}/)).closest('li')!;
    // Not a start: the only button is the takeover of the match (SCO-004 AC2).
    expect(row.querySelectorAll('button')).toHaveLength(1);
    expect(row.querySelector('button')!.textContent).toBe('takeover.open');
    expect(document.body.textContent).not.toContain('other-device-not-real');
  }, 30_000);

  it('SCO-003 AC2: a match another device started in between is refused as already live, in Slovak, and the name stays', async () => {
    renderList();
    fireEvent.click((await screen.findByText(/Peter Novák/)).closest('button')!);
    await screen.findByRole('dialog');
    // Another device wins the race while this sheet is open.
    await database.db.update(matchesTable).set({ status: 'in_play', refereeName: 'Eva Mrázová', lockDeviceId: 'other-device-not-real', lockExpiry: new Date(Date.now() + 60_000) }).where(eq(matchesTable.id, ids.queued));
    await startFromSheet('Dušan Hudák', 'Peter Novák');
    expect(await screen.findByText('start.error_already_live')).toBeTruthy();
    // The start can no longer happen: the sheet closes and the list shows the match as live.
    expect(screen.queryByRole('dialog')).toBeNull();
    expect((await screen.findAllByText(/list\.live_referee\{"name":"Eva Mrázová"\}/)).length).toBeGreaterThan(0);
    expect(mockNavigate).not.toHaveBeenCalled();
  }, 30_000);

  it('SCO-002 AC1: without a referee session the real server answers 401 and the screen goes back to the PIN', async () => {
    cookie = '';
    renderList();
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/referee/pin', params: { tournamentId: '' }, replace: true }));
  }, 30_000);
});
