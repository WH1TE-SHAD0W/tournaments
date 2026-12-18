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
const within = (el: HTMLElement) => rtl.within(el);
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

  it('TAB-001 AC1: adds a table through the real route and the database keeps it with its label', async () => {
    for (const label of ['Stôl 1', 'Stôl 2', 'Stôl 3', 'Stôl 4']) await addRow(label);
    renderPanel();
    const input = await screen.findByLabelText('NÁZOV NOVÉHO STOLA');
    fireEvent.change(input, { target: { value: '  Stôl 5  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pridať stôl' }));
    expect(await screen.findByText('Pridaný stôl: Stôl 5.')).toBeTruthy();
    expect(await labelsInDb()).toEqual(['Stôl 1', 'Stôl 2', 'Stôl 3', 'Stôl 4', 'Stôl 5']);
  });

  it('TAB-001 AC1: the server refuses an eleventh table when another admin added the tenth after the screen loaded', async () => {
    for (let i = 1; i <= 9; i++) await addRow(`Stôl ${i}`);
    renderPanel();
    await screen.findByText('9 stolov');
    await addRow('Stôl 10');
    fireEvent.change(screen.getByLabelText('NÁZOV NOVÉHO STOLA'), { target: { value: 'Stôl 11' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pridať stôl' }));
    expect(
      await screen.findByText('Podujatie už má 10 stolov, nový stôl sa nepridal. Zoznam sa obnovil. Ak chcete pridať ďalší, najprv odstráňte jeden stôl.'),
    ).toBeTruthy();
    expect(await labelsInDb()).not.toContain('Stôl 11');
    expect((screen.getByLabelText('NÁZOV NOVÉHO STOLA') as HTMLInputElement).value).toBe('Stôl 11');
  });

  it('TAB-001 AC1: a rename is saved in the database and the list shows the server label', async () => {
    const id = await addRow('Stôl 1');
    for (let i = 2; i <= 4; i++) await addRow(`Stôl ${i}`);
    renderPanel();
    const input = (await screen.findByDisplayValue('Stôl 1')) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Hala A' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Premenovať' })[0]);
    expect(await screen.findByText('Uložený názov: Hala A.')).toBeTruthy();
    const [row] = await database.db.select().from(tablesTable).where(eq(tablesTable.id, id));
    expect(row.label).toBe('Hala A');
  });

  it('TAB-001 AC1: a table removed by another admin makes the rename say it is gone and keeps the other rows', async () => {
    const id = await addRow('Stôl 1');
    for (let i = 2; i <= 4; i++) await addRow(`Stôl ${i}`);
    renderPanel();
    const input = (await screen.findByDisplayValue('Stôl 1')) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Stôl 1 nový' } });
    await database.db.delete(tablesTable).where(eq(tablesTable.id, id));
    fireEvent.click(screen.getAllByRole('button', { name: 'Premenovať' })[0]);
    expect(await screen.findByText('Tento stôl už neexistuje. Iný správca ho medzitým odstránil. Zoznam sa obnovil.')).toBeTruthy();
    expect(await labelsInDb()).toEqual(['Stôl 2', 'Stôl 3', 'Stôl 4']);
  });

  it('TAB-001 AC1: removing a table with a waiting match is refused by the server and stays', async () => {
    for (let i = 1; i <= 4; i++) await addRow(`Stôl ${i}`);
    const busy = await addRow('Stôl 5');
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
    fireEvent.click(await screen.findByRole('button', { name: 'Odstrániť stôl s názvom Stôl 5' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Odstrániť stôl' }));
    expect(
      await screen.findByText('Stôl sa nedá odstrániť, kým má zápasy v rade alebo v hre. Stôl sa neodstránil.'),
    ).toBeTruthy();
    expect(await labelsInDb()).toContain('Stôl 5');
  });

  it('TAB-001 AC1: removing a table with nothing waiting deletes it; at 4 tables the removal is off and the reason is shown', async () => {
    for (let i = 1; i <= 4; i++) await addRow(`Stôl ${i}`);
    await addRow('Stôl 5');
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Odstrániť stôl s názvom Stôl 5' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Odstrániť stôl' }));
    expect(await screen.findByText('Odstránený stôl: Stôl 5.')).toBeTruthy();
    expect(await labelsInDb()).toEqual(['Stôl 1', 'Stôl 2', 'Stôl 3', 'Stôl 4']);
    await waitFor(() => expect(screen.getByText('Podujatie musí mať aspoň 4 stoly, preto sa stôl nedá odstrániť.')).toBeTruthy());
  });
});

