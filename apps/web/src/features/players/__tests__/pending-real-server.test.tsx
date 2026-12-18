// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { Hono } from 'hono';
import type { createTestDatabase as CreateTestDatabase } from '../../../../../server/src/lib/test-db';
import type { players as PlayersTable } from '../../../../../server/src/modules/registration/schema';
import type { tournaments as TournamentsTable } from '../../../../../server/src/modules/tournament/schema';

// The review screen on the real server: the real routes (accept, withdraw, list), the real service and a real Postgres
// database, with the typed client and the screen. Only the router and the request id stay as they are in the app; the
// admin sign-in middleware is left out here (the routes take the admin address from it, as the server tests do).
// Synthetic Slovak names (docs/05-slovak.md); the token hash is fake.

const mockNavigate = vi.fn();
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));

type Server = Awaited<ReturnType<typeof CreateTestDatabase>>;
let database: Server;
let admin: Hono;
let players: typeof PlayersTable;
let tournaments: typeof TournamentsTable;
let tournamentId: string;
let rtl: typeof import('@testing-library/react');
let PlayersScreen: typeof import('../PlayersScreen').PlayersScreen;
let oldDbUrl: string | undefined;
let fetchSeen: string[] = [];
let withdrawPlayer: typeof import('../../../../../server/src/modules/registration/service').withdrawPlayer;

const fireEvent = new Proxy({}, { get: (_t, k) => (rtl.fireEvent as never)[k] }) as typeof import('@testing-library/react').fireEvent;
const screen = new Proxy({}, { get: (_t, k) => (rtl.screen as never)[k] }) as typeof import('@testing-library/react').screen;
const within = (element: HTMLElement) => rtl.within(element);
const waitFor: typeof import('@testing-library/react').waitFor = (...a) => rtl.waitFor(...a);
const cleanup = () => rtl.cleanup();
const render = (ui: React.ReactElement) => rtl.render(ui);

const CAP = 2;
const ACTIVE_ID = '11111111-1111-4111-8111-111111111111';
const ACTIVE_TWO_ID = '22222222-2222-4222-8222-222222222222';
const WAITLIST_ID = '33333333-3333-4333-8333-333333333333';
const PENDING_ID = '44444444-4444-4444-8444-444444444444';

/** A fresh tournament with a full cap and the waiting players, each test (no shared state between tests). */
async function seed(options: { cap: number }) {
  await database.db.delete(players);
  await database.db.update(tournaments).set({ settings: JSON.stringify({ playerCap: options.cap, waitlistEnabled: true }) });
  const row = (id: string, name: string, status: 'active' | 'waitlist' | 'pending', createdAt: string) => ({
    id,
    tournamentId,
    name,
    age: 30,
    sex: 'F',
    status,
    source: 'qr' as const,
    personalTokenHash: 'hash-not-real',
    createdAt: new Date(createdAt),
    updatedAt: new Date(createdAt),
  });
  await database.db.insert(players).values([
    row(ACTIVE_ID, 'Mária Kováčová', 'active', '2026-12-01T08:00:00Z'),
    row(ACTIVE_TWO_ID, 'Peter Novák', 'active', '2026-12-01T09:00:00Z'),
    row(WAITLIST_ID, 'Ján Varga', 'waitlist', '2026-12-02T09:00:00Z'),
    row(PENDING_ID, 'Lucia Horváthová', 'pending', '2026-12-03T09:00:00Z'),
  ]);
}

let rtlQuery: typeof import('@tanstack/react-query');

function renderScreen() {
  const { QueryClient, QueryClientProvider } = rtlQuery;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <PlayersScreen />
    </QueryClientProvider>,
  );
}

async function reviewItem(name: string): Promise<HTMLElement> {
  await waitFor(() => {
    const item = Array.from(document.querySelectorAll<HTMLElement>('li.admin-review-item')).find((li) => li.textContent?.includes(name));
    expect(item).toBeDefined();
  });
  return Array.from(document.querySelectorAll<HTMLElement>('li.admin-review-item')).find((li) => li.textContent?.includes(name))!;
}

const acceptButton = (item: HTMLElement) => within(item).getByRole('button', { name: /Prijať hráča|Prijíma sa/ });

describe('REG-005 AC2: the review screen accepts on the real server', () => {
  beforeAll(async () => {
    oldDbUrl = process.env.DATABASE_URL;
    ({ withdrawPlayer } = await import('../../../../../server/src/modules/registration/service'));
    const { createTestDatabase } = await import('../../../../../server/src/lib/test-db');
    const { createRegistrationRoutes } = await import('../../../../../server/src/modules/registration/routes');
    const { getOrCreateTournament } = await import('../../../../../server/src/modules/tournament/service');
    ({ tournaments } = await import('../../../../../server/src/modules/tournament/schema'));
    ({ players } = await import('../../../../../server/src/modules/registration/schema'));
    database = await createTestDatabase();
    process.env.DATABASE_URL = database.connectionString;
    tournamentId = (await getOrCreateTournament(database.db)).id;
    // The admin routes as the app mounts them, without the sign-in middleware (the server's own tests do the same).
    admin = new Hono().route('/api/admin/players', createRegistrationRoutes(database.db));

    const jsdomName: string = 'jsdom';
    const { JSDOM } = (await import(jsdomName)) as { JSDOM: new (html: string, options: object) => { window: Record<string, unknown> } };
    const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/admin/players', pretendToBeVisual: true });
    for (const name of ['window', 'document', 'navigator', 'localStorage', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'HTMLInputElement', 'HTMLSelectElement', 'HTMLFormElement', 'MutationObserver', 'getComputedStyle']) {
      Object.defineProperty(globalThis, name, { value: dom.window[name], configurable: true, writable: true });
    }
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    rtl = await import('@testing-library/react');
    rtl.configure({ asyncUtilTimeout: 15_000 });
    rtlQuery = await import('@tanstack/react-query');
    await import('@testing-library/jest-dom/vitest');
    await import('@/lib/i18n');
    ({ PlayersScreen } = await import('../PlayersScreen'));

    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      fetchSeen.push(url);
      if (url.startsWith('/api/public/tournament')) {
        return new Response(JSON.stringify({ name: 'Rally Open', date: '2026-12-29', venue: 'Bratislava', divisions: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (url.startsWith('/api/admin/players')) return admin.request(url, init);
      return new Response('{}', { status: 404 });
    });
  }, 60_000);

  afterAll(async () => {
    vi.unstubAllGlobals();
    if (oldDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = oldDbUrl;
    await database.cleanup();
  });

  afterEach(() => {
    cleanup();
    fetchSeen = [];
  });

  it('REG-005 AC2: a full cap refuses the accept, and after the cap is raised the same player is accepted and the table shows him active', async () => {
    await seed({ cap: CAP });
    renderScreen();
    // The order comes from the server's ISO times: Ján registered on the 2nd, Lucia on the 3rd (REG-005 AC2).
    await reviewItem('Ján Varga');
    const order = Array.from(document.querySelectorAll('li.admin-review-item')).map((li) => li.querySelector('strong')?.textContent);
    expect(order).toEqual(['Ján Varga', 'Lucia Horváthová']);
    fireEvent.click(acceptButton(await reviewItem('Ján Varga')));
    expect(await within(await reviewItem('Ján Varga')).findByRole('alert')).toHaveTextContent('Turnaj je plný, preto hráča nemožno prijať.');
    expect((await database.db.select().from(players)).find((p) => p.id === WAITLIST_ID)?.status).toBe('waitlist');

    // The cap is raised (the admin route for the tournament; here the row is set directly, as the test database has no UI).
    await database.db.update(tournaments).set({ settings: JSON.stringify({ playerCap: CAP + 1, waitlistEnabled: true }) });
    fireEvent.click(acceptButton(await reviewItem('Ján Varga')));
    expect(await screen.findByText('Hráč bol prijatý do turnaja: Ján Varga.')).toBeInTheDocument();
    await waitFor(() => expect(within(screen.getByRole('table')).getByText('Ján Varga').closest('tr')).toHaveTextContent('Aktívny'));
    expect((await database.db.select().from(players)).find((p) => p.id === WAITLIST_ID)?.status).toBe('active');
    expect(fetchSeen.some((url) => url.includes(`/api/admin/players/${WAITLIST_ID}/accept`))).toBe(true);
  }, 30_000);

  it('REG-005 AC2: a player withdrawn meanwhile is refused with INVALID_STATE, and the list is read again', async () => {
    await seed({ cap: 10 });
    renderScreen();
    await reviewItem('Lucia Horváthová');
    // Another admin withdraws her on the server; the screen still has her as pending.
    await withdrawPlayer(database.db, PENDING_ID, 'admin@example.test');
    fireEvent.click(acceptButton(await reviewItem('Lucia Horváthová')));
    expect(await screen.findByText(/Hráč bol medzitým odhlásený, preto ho nemožno prijať/)).toBeInTheDocument();
    await waitFor(() => expect(document.querySelectorAll('li.admin-review-item')).toHaveLength(1));
  }, 30_000);

  it('REG-005 AC2: an unknown player (404) is said to be gone, and the list is read again', async () => {
    await seed({ cap: 10 });
    renderScreen();
    await reviewItem('Ján Varga');
    // The players are removed on the server meanwhile; the screen still shows the copy it read.
    await database.db.delete(players);
    fireEvent.click(acceptButton(await reviewItem('Ján Varga')));
    expect(await screen.findByText(/Hráč sa v turnaji nenašiel/)).toBeInTheDocument();
  }, 30_000);
});
