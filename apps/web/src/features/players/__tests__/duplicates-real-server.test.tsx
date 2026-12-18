// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { Hono } from 'hono';
import type { createTestDatabase as CreateTestDatabase } from '../../../../../server/src/lib/test-db';
import type { players as PlayersTable } from '../../../../../server/src/modules/registration/schema';
import type { matches as MatchesTable } from '../../../../../server/src/modules/scoring/schema';

// The possible-duplicates section on the real server: the real routes (duplicates, merge), the real merge and a real Postgres
// database, with the typed client and the section. Only the router, the request id and the database are real here; the admin
// sign-in middleware is left out (the routes take the admin address from it, as the server tests do). Synthetic Slovak names
// (docs/05-slovak.md); no contact data is seeded.

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));

type Server = Awaited<ReturnType<typeof CreateTestDatabase>>;
let database: Server;
let admin: Hono;
let players: typeof PlayersTable;
let matches: typeof MatchesTable;
let rtl: typeof import('@testing-library/react');
let rtlQuery: typeof import('@tanstack/react-query');
let DuplicatePairs: typeof import('../DuplicatePairs').DuplicatePairs;
let registeredText: typeof import('../duplicates-model').registeredText;
let oldDbUrl: string | undefined;
let divisionId: string;
let tournamentId: string;

const fireEvent = new Proxy({}, { get: (_t, k) => (rtl.fireEvent as never)[k] }) as typeof import('@testing-library/react').fireEvent;
const screen = new Proxy({}, { get: (_t, k) => (rtl.screen as never)[k] }) as typeof import('@testing-library/react').screen;
const within = (element: HTMLElement) => rtl.within(element);
const waitFor: typeof import('@testing-library/react').waitFor = (...a) => rtl.waitFor(...a);
const cleanup = () => rtl.cleanup();
const render = (ui: React.ReactElement) => rtl.render(ui);

const K = '11111111-1111-4111-8111-111111111111'; // Mária Kováčová, registered first: the earlier record, preset to stay
const R = '22222222-2222-4222-8222-222222222222'; // maria kovacova, registered later: the duplicate, preset to go
const X = '33333333-3333-4333-8333-333333333333'; // Peter Novák, the partner of the duplicate's match
const T1 = '44444444-4444-4444-8444-444444444444'; // a third record with the same name, age and sex
const M1 = '55555555-5555-4555-8555-555555555555';

const K_AT = '2026-12-01T08:00:00Z';
const R_AT = '2026-12-05T08:00:00Z';
const T1_AT = '2026-12-03T08:00:00Z';

const row = (id: string, name: string, age: number, createdAt: string) => ({
  id,
  tournamentId,
  name,
  age,
  sex: 'F' as const,
  status: 'active' as const,
  source: 'qr' as const,
  personalTokenHash: 'hash-not-real',
  divisionId,
  createdAt: new Date(createdAt),
  updatedAt: new Date(createdAt),
});

/** A fresh set of records for each test: no shared state between tests. */
async function seed(extra: Array<ReturnType<typeof row>> = []) {
  await database.db.delete(matches);
  await database.db.delete(players);
  await database.db.insert(players).values([
    row(K, 'Mária Kováčová', 34, K_AT),
    row(R, 'maria kovacova', 34, R_AT),
    row(X, 'Peter Novák', 40, '2026-12-02T08:00:00Z'),
    ...extra,
  ]);
}

const matchRow = (status: 'scheduled' | 'in_play') => ({
  id: M1,
  divisionId,
  playerAId: X,
  playerBId: R,
  stage: 'group' as const,
  round: 1,
  status,
});

function renderSection() {
  const { QueryClient, QueryClientProvider } = rtlQuery;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <DuplicatePairs disabled={false} onMerged={() => undefined} actionToken={0} />
    </QueryClientProvider>,
  );
}

const pairItems = () => Array.from(document.querySelectorAll<HTMLElement>('li.admin-duplicate-pair'));
/** The removed block of the open confirmation: the record the merge deletes. */
const removedBlock = () => screen.getByRole('dialog').querySelector<HTMLElement>('[data-record="removed"]')!;

describe('REG-004 AC2: the duplicates section merges on the real server', () => {
  beforeAll(async () => {
    oldDbUrl = process.env.DATABASE_URL;
    const { createTestDatabase } = await import('../../../../../server/src/lib/test-db');
    const { createRegistrationRoutes } = await import('../../../../../server/src/modules/registration/routes');
    const { getOrCreateTournament } = await import('../../../../../server/src/modules/tournament/service');
    const { divisions } = await import('../../../../../server/src/modules/divisions/schema');
    ({ players } = await import('../../../../../server/src/modules/registration/schema'));
    ({ matches } = await import('../../../../../server/src/modules/scoring/schema'));
    database = await createTestDatabase();
    process.env.DATABASE_URL = database.connectionString;
    tournamentId = (await getOrCreateTournament(database.db)).id;
    divisionId = (await database.db.select().from(divisions))[0].id;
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
    ({ DuplicatePairs } = await import('../DuplicatePairs'));
    ({ registeredText } = await import('../duplicates-model'));

    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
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
  });

  it('REG-004 AC2: one merge button; the earlier registration stays and the match of the removed player moves to it; the notice names both records', async () => {
    await seed();
    await database.db.insert(matches).values(matchRow('scheduled'));
    renderSection();
    const item = await waitFor(() => {
      const found = pairItems();
      expect(found).toHaveLength(1);
      return found[0];
    });
    expect(within(item).queryAllByRole('radio')).toHaveLength(0);
    fireEvent.click(within(item).getByRole('button', { name: /^Zlúčiť záznamy:/ }));
    expect(removedBlock()).toHaveTextContent('maria kovacova');
    expect(removedBlock()).toHaveTextContent(registeredText(R_AT, 'sk') ?? '__');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Zlúčiť záznamy' }));
    expect(
      await screen.findByText(
        `Záznam maria kovacova, prihlásený ${registeredText(R_AT, 'sk')} bol zlúčený do záznamu Mária Kováčová, prihlásený ${registeredText(K_AT, 'sk')}. Presunutý je 1 zápas.`,
      ),
    ).toBeInTheDocument();
    const left = await database.db.select().from(players);
    expect(left.map((p) => p.id).sort()).toEqual([K, X].sort());
    const [moved] = await database.db.select().from(matches);
    expect(moved).toMatchObject({ id: M1, playerAId: X, playerBId: K });
  }, 30_000);

  it('REG-004 AC2: a refused merge (a match of the duplicate is in play) names the match count, and changes nothing', async () => {
    await seed();
    await database.db.insert(matches).values(matchRow('in_play'));
    renderSection();
    const item = await waitFor(() => {
      const found = pairItems();
      expect(found).toHaveLength(1);
      return found[0];
    });
    fireEvent.click(within(item).getByRole('button', { name: /^Zlúčiť záznamy:/ }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Zlúčiť záznamy' }));
    const alert = await waitFor(() => within(pairItems()[0]).getByRole('alert'));
    expect(alert).toHaveTextContent('Počet zápasov, ktoré bránia zlúčeniu: 1');
    expect(await database.db.select().from(players)).toHaveLength(3);
    expect((await database.db.select().from(matches))[0]).toMatchObject({ playerBId: R });
  }, 30_000);

  it('REG-004 AC2: with three equal records the deleted record is the one the dialog shows as deleted, and it is the one gone from the database', async () => {
    await seed([row(T1, 'Mária Kováčová', 34, T1_AT)]);
    renderSection();
    expect(await screen.findByRole('heading', { name: 'Možné duplicity: 3 dvojice' })).toBeInTheDocument();
    // Pick the pair that holds the middle registration (T1) and the earliest one (K): the dialog preset keeps K and removes T1.
    const item = pairItems().find((li) => li.textContent?.includes(registeredText(T1_AT, 'sk') ?? '') && li.textContent?.includes(registeredText(K_AT, 'sk') ?? ''));
    if (!item) throw new Error('no pair of K and T1');
    fireEvent.click(within(item).getByRole('button', { name: /^Zlúčiť záznamy:/ }));
    const shownRemovedTime = removedBlock().textContent ?? '';
    expect(shownRemovedTime).toContain(registeredText(T1_AT, 'sk') ?? '__');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Zlúčiť záznamy' }));
    expect(await screen.findByRole('heading', { name: 'Možná duplicita: 1 dvojica' })).toBeInTheDocument();
    const ids = (await database.db.select().from(players)).map((p) => p.id).sort();
    // The record shown as deleted (T1) is gone; the one kept (K) and the other one (R) remain.
    expect(ids).toEqual([K, R, X].sort());
  }, 30_000);

  it('REG-004 AC2: a swap made before the merge deletes exactly the record the dialog shows as deleted', async () => {
    await seed([row(T1, 'Mária Kováčová', 34, T1_AT)]);
    renderSection();
    expect(await screen.findByRole('heading', { name: 'Možné duplicity: 3 dvojice' })).toBeInTheDocument();
    const item = pairItems().find((li) => li.textContent?.includes(registeredText(K_AT, 'sk') ?? '') && li.textContent?.includes(registeredText(R_AT, 'sk') ?? ''));
    if (!item) throw new Error('no pair of K and R');
    fireEvent.click(within(item).getByRole('button', { name: /^Zlúčiť záznamy:/ }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Vymeniť, ktorý záznam zostane' }));
    // Swapped: the later registration (R) stays, and K is the record shown as deleted.
    expect(removedBlock().textContent ?? '').toContain(registeredText(K_AT, 'sk') ?? '__');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Zlúčiť záznamy' }));
    await waitFor(async () => expect(await database.db.select().from(players)).toHaveLength(3));
    const ids = (await database.db.select().from(players)).map((p) => p.id).sort();
    // K (the record the dialog showed as deleted) is gone; R (kept by the swap), T1 and X remain.
    expect(ids).toEqual([R, T1, X].sort());
  }, 30_000);
});
