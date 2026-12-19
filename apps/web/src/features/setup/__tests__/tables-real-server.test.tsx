// @vitest-environment node
// Since #1024 a tournament's id is generated: fixtures read the stored one in the insert.
import { theTournamentId } from '../../../../../server/src/lib/test-tournament';
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { eq } from '../../../../../server/node_modules/drizzle-orm';
import type { createApp as CreateApp } from '../../../../../server/src/app';
import type { createTestDatabase as CreateTestDatabase } from '../../../../../server/src/lib/test-db';

// TAB-001 AC1 against the real server: the real tables panel, the real typed client, the real admin routes
// (createApp, /api/admin/tables), a real Postgres database and a real admin session (Better Auth, signed cookie).
// Only the browser's DOM is simulated. Synthetic labels and players only.

type Server = Awaited<ReturnType<typeof CreateTestDatabase>>;
let database: Server;
let app: ReturnType<typeof CreateApp>;
let rtl: typeof import('@testing-library/react');
let TablesPanel: typeof import('../TablesPanel').TablesPanel;
let QueryClient: typeof import('@tanstack/react-query').QueryClient;
let QueryClientProvider: typeof import('@tanstack/react-query').QueryClientProvider;
let i18n: typeof import('@/lib/i18n').default;
let tablesTable: typeof import('../../../../../server/src/modules/tables/schema').tables;
let tournamentId = '';
let cookie = '';
let oldDbUrl: string | undefined;
let seeded = 0;
let matchesRef: typeof import('../../../../../server/src/modules/scoring/schema').matches;
let playerIds: string[] = [];

const fireEvent = new Proxy({}, { get: (_t, k) => (rtl.fireEvent as never)[k] }) as typeof import('@testing-library/react').fireEvent;
const screen = new Proxy({}, { get: (_t, k) => (rtl.screen as never)[k] }) as typeof import('@testing-library/react').screen;
const waitFor: typeof import('@testing-library/react').waitFor = (...a) => rtl.waitFor(...a);

/** A table row in the database for the current tournament (the panel reads it back from the real route). */
async function addRow(label: string, status: 'free' | 'out_of_service' = 'free') {
  const id = `tbl-${++seeded}-${Math.random().toString(36).slice(2, 8)}`;
  await database.db.insert(tablesTable).values({ id, tournamentId, label, status });
  return id;
}

async function labelsInDb(): Promise<string[]> {
  const rows = await database.db.select().from(tablesTable).where(eq(tablesTable.tournamentId, tournamentId));
  return rows.map((r) => r.label).sort();
}

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  rtl.render(
    <QueryClientProvider client={client}>
      <TablesPanel />
    </QueryClientProvider>,
  );
}

describe('TAB-001 AC1: the tables panel against the real server', () => {
  beforeAll(async () => {
    oldDbUrl = process.env.DATABASE_URL;
    const { createApp } = await import('../../../../../server/src/app');
    const { createTestDatabase } = await import('../../../../../server/src/lib/test-db');
    const { createAuth } = await import('../../../../../server/src/modules/auth/auth');
    const { user } = await import('../../../../../server/src/modules/auth/schema');
    const { getOrCreateTournament } = await import('../../../../../server/src/modules/tournament/service');
    const { divisions } = await import('../../../../../server/src/modules/divisions/schema');
    const { groups } = await import('../../../../../server/src/modules/divisions/group-schema');
    const { players } = await import('../../../../../server/src/modules/registration/schema');
    const { matches } = await import('../../../../../server/src/modules/scoring/schema');
    ({ tables: tablesTable } = await import('../../../../../server/src/modules/tables/schema'));
    database = await createTestDatabase();
    process.env.DATABASE_URL = database.connectionString;
    app = createApp({ db: database.db });

    // A real admin session: sign up, make the account an admin, sign in and keep the signed cookie.
    const auth = createAuth(database.db);
    const email = 'admin.tables@example.test';
    await auth.api.signUpEmail({ body: { email, password: 'Password123!', name: 'Správca Test' }, asResponse: false });
    await database.db.update(user).set({ role: 'platform_admin', emailVerified: true }).where(eq(user.email, email));
    const signin = await auth.api.signInEmail({ body: { email, password: 'Password123!' }, asResponse: true });
    cookie = (signin.headers.get('set-cookie') || '').split(';')[0];
    expect(cookie).not.toBe('');

    const tournament = await getOrCreateTournament(database.db);
    tournamentId = tournament.id;

    // One scheduled match on table 5 for the MATCH_LOCKED case: two synthetic players, a division and a group.
    await database.db.insert(divisions).values({ id: 'div-tab', tournamentId, name: 'Deti', stage: 'group_stage' });
    await database.db.insert(groups).values({ id: 'grp-tab', divisionId: 'div-tab', name: 'Skupina A' });
    const ps = await database.db
      .insert(players)
      .values([
        { tournamentId: theTournamentId, name: 'Jozef Horváth', age: 12, sex: 'M', phone: '+421 900 000 001', email: 'p1@example.test', personalTokenHash: 'test-hash-tab-1' },
        { tournamentId: theTournamentId, name: 'Mária Kováčová', age: 13, sex: 'F', phone: '+421 900 000 002', email: 'p2@example.test', personalTokenHash: 'test-hash-tab-2' },
      ])
      .returning();
    matchesRef = matches;
    playerIds = [ps[0].id, ps[1].id];

    const jsdomName: string = 'jsdom';
    const { JSDOM } = (await import(jsdomName)) as { JSDOM: new (html: string, options: object) => { window: Record<string, unknown> } };
    const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/admin', pretendToBeVisual: true });
    for (const name of ['window', 'document', 'navigator', 'localStorage', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'HTMLInputElement', 'HTMLSelectElement', 'HTMLFormElement', 'MutationObserver', 'getComputedStyle']) {
      Object.defineProperty(globalThis, name, { value: dom.window[name], configurable: true, writable: true });
    }
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    rtl = await import('@testing-library/react');
    rtl.configure({ asyncUtilTimeout: 15_000 });
    ({ TablesPanel } = await import('../TablesPanel'));
    ({ QueryClient, QueryClientProvider } = await import('@tanstack/react-query'));
    i18n = (await import('@/lib/i18n')).default;
    await i18n.changeLanguage('sk');

    // The typed client's /api/admin calls go to the real app, with the admin's cookie; nothing else is reachable.
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (!url.startsWith('/api/admin')) return new Response('{}', { status: 404 });
      const headers = new Headers(init?.headers);
      headers.set('Cookie', cookie);
      return app.request(url, { method: init?.method, headers, body: init?.body ?? undefined });
    });
  }, 60_000);

  afterEach(async () => {
    rtl.cleanup();
    await database.db.delete(matchesRef).where(eq(matchesRef.divisionId, 'div-tab'));
    await database.db.delete(tablesTable).where(eq(tablesTable.tournamentId, tournamentId));
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    if (oldDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = oldDbUrl;
    await database.cleanup();
  });

  it('TAB-001 AC1: pressing an unselected number adds the table labelled with that number; the database keeps it', async () => {
    for (let i = 1; i <= 2; i++) await addRow(String(i));
    renderPanel();
    const three = await screen.findByRole('button', { name: 'Stôl 3' });
    expect(three.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(three);
    expect(await screen.findByText('Pridaný stôl: 3.')).toBeTruthy();
    expect(await labelsInDb()).toEqual(['1', '2', '3']);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Stôl 3' }).getAttribute('aria-pressed')).toBe('true'));
    expect(screen.getByText('3 stoly')).toBeTruthy();
  });

  it('TAB-001 AC1: the server refuses a table beyond the maximum when another admin added the last one after the screen loaded', async () => {
    for (let i = 1; i <= 11; i++) await addRow(String(i));
    renderPanel();
    await screen.findByText('11 stolov');
    await addRow('Hala B');
    fireEvent.click(screen.getByRole('button', { name: 'Stôl 12' }));
    expect(
      await screen.findByText('Podujatie už má 12 stolov, nový stôl sa nepridal. Zoznam sa obnovil. Ak chcete pridať ďalší, najprv odstráňte jeden stôl.'),
    ).toBeTruthy();
    expect(await labelsInDb()).not.toContain('12');
  });

  it('TAB-001 AC1: a table with a waiting match (read from the real board) is selected and off before any tap, with its reason; the database keeps it', async () => {
    for (let i = 1; i <= 2; i++) await addRow(String(i));
    const busy = await addRow('3');
    await database.db.insert(matchesRef).values({
      id: `m-tab-${busy}`,
      divisionId: 'div-tab',
      groupId: 'grp-tab',
      round: 1,
      bestOf: 3,
      playerAId: playerIds[0],
      playerBId: playerIds[1],
      tableId: busy,
      queuePosition: 0,
      status: 'scheduled',
    });
    renderPanel();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Stôl 3' }).getAttribute('aria-disabled')).toBe('true'));
    const three = screen.getByRole('button', { name: 'Stôl 3' });
    expect(three.getAttribute('aria-pressed')).toBe('true');
    expect(document.getElementById(three.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
      'Stôl má zápasy v rade alebo v hre, preto sa nedá odstrániť.',
    );
    fireEvent.click(three);
    expect(await labelsInDb()).toContain('3');
    expect(screen.queryByText(/Odstránený stôl/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Stôl 2' }).getAttribute('aria-disabled')).toBeNull();
  });

  it('TAB-001 AC1: deselecting a table with nothing waiting deletes it; at 2 tables removal is off with its reason', async () => {
    for (let i = 1; i <= 3; i++) await addRow(String(i));
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Stôl 3' }));
    expect(await screen.findByText('Odstránený stôl: 3.')).toBeTruthy();
    expect(await labelsInDb()).toEqual(['1', '2']);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Stôl 1' }).getAttribute('aria-disabled')).toBe('true'));
    expect(screen.getAllByText('Podujatie musí mať aspoň 2 stoly, preto sa stôl nedá odstrániť.').length).toBeGreaterThan(0);
  });
});

