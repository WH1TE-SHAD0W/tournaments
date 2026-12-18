// @vitest-environment node
// Since #1024 a tournament's id is generated: fixtures read the stored one in the insert.
import { theTournamentId } from '../../../../../server/src/lib/test-tournament';
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { Hono } from 'hono';
import type { createTestDatabase as CreateTestDatabase } from '../../../../../server/src/lib/test-db';
import type { players as PlayersTable } from '../../../../../server/src/modules/registration/schema';

// The import dialog on the real server: the real preview and save routes, the real parser and the real database. Only the
// router and the database are real here (the admin sign-in is left out, as the server's own tests do). Synthetic Slovak
// names (docs/05-slovak.md); no contact data is pasted.

type Server = Awaited<ReturnType<typeof CreateTestDatabase>>;
let database: Server;
let admin: Hono;
let players: typeof PlayersTable;
let rtl: typeof import('@testing-library/react');
let rtlQuery: typeof import('@tanstack/react-query');
let ImportDialog: typeof import('../ImportDialog').ImportDialog;
let oldDbUrl: string | undefined;

const fireEvent = new Proxy({}, { get: (_t, k) => (rtl.fireEvent as never)[k] }) as typeof import('@testing-library/react').fireEvent;
const screen = new Proxy({}, { get: (_t, k) => (rtl.screen as never)[k] }) as typeof import('@testing-library/react').screen;
const waitFor: typeof import('@testing-library/react').waitFor = (...a) => rtl.waitFor(...a);

const EXISTING_ID = '11111111-1111-4111-8111-111111111111';

/** The text as an admin pastes it from a spreadsheet: a header, quotes, CRLF, a semicolon list. */
const LIST = ['Meno;Vek;Pohlavie', '"Mária Kováčová";34;Žena', 'Jozef Horváth;41;muž', 'Lucia Szabová;9;F', 'Peter Novák;x;M'].join('\r\n');

async function seed() {
  await database.db.delete(players);
  await database.db.insert(players).values({ tournamentId: theTournamentId,
    id: EXISTING_ID,
    name: 'Mária Kováčová',
    age: 34,
    sex: 'F',
    status: 'active',
    source: 'qr',
    personalTokenHash: 'test-token-not-real',
  });
}

function renderDialog() {
  const { QueryClient, QueryClientProvider } = rtlQuery;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onSaved = vi.fn();
  rtl.render(
    <QueryClientProvider client={client}>
      <ImportDialog players={[{ id: EXISTING_ID, name: 'Mária Kováčová', age: 34, sex: 'F', status: 'active', source: 'qr', divisionId: null, phone: null, email: null, createdAt: null }]} onClose={() => undefined} onSaved={onSaved} />
    </QueryClientProvider>,
  );
  return { onSaved };
}

const paste = (text: string) => fireEvent.change(screen.getByLabelText('Zoznam hráčov'), { target: { value: text } });

describe('REG-007 AC2: the import dialog on the real server', () => {
  beforeAll(async () => {
    oldDbUrl = process.env.DATABASE_URL;
    const { createTestDatabase } = await import('../../../../../server/src/lib/test-db');
    const { createRegistrationRoutes } = await import('../../../../../server/src/modules/registration/routes');
    const { getOrCreateTournament } = await import('../../../../../server/src/modules/tournament/service');
    ({ players } = await import('../../../../../server/src/modules/registration/schema'));
    database = await createTestDatabase();
    process.env.DATABASE_URL = database.connectionString;
    await getOrCreateTournament(database.db);
    admin = new Hono().route('/api/admin/players', createRegistrationRoutes(database.db));

    const jsdomName: string = 'jsdom';
    const { JSDOM } = (await import(jsdomName)) as { JSDOM: new (html: string, options: object) => { window: Record<string, unknown> } };
    const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/admin/players', pretendToBeVisual: true });
    for (const name of ['window', 'document', 'navigator', 'localStorage', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'HTMLFormElement', 'MutationObserver', 'getComputedStyle']) {
      Object.defineProperty(globalThis, name, { value: dom.window[name], configurable: true, writable: true });
    }
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    rtl = await import('@testing-library/react');
    rtl.configure({ asyncUtilTimeout: 15_000 });
    rtlQuery = await import('@tanstack/react-query');
    await import('@testing-library/jest-dom/vitest');
    await import('@/lib/i18n');
    ({ ImportDialog } = await import('../ImportDialog'));

    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.startsWith('/api/admin/players')) return admin.request(url, init);
      return new Response('{}', { status: 404 });
    });
  }, 60_000);

  afterEach(async () => {
    rtl.cleanup();
    await seed();
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    if (oldDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = oldDbUrl;
  });

  it('REG-007 AC2: the preview of a spreadsheet paste (header, quotes, CRLF, Slovak sex words) comes from the server', async () => {
    await seed();
    renderDialog();
    paste(LIST);
    fireEvent.click(screen.getByRole('button', { name: 'Zobraziť náhľad' }));
    expect(await screen.findByText('Riadkov: 4. V poriadku: 1. Možné duplicity: 1. Neplatné: 2. Pridá sa: 2.')).toBeInTheDocument();
    const table = screen.getByRole('region', { name: 'Náhľad riadkov' });
    expect(table).toHaveTextContent('Možná duplicita, pridá sa: rovnaký ako hráč Mária Kováčová.');
  });

  it('REG-007 AC2: the save writes the rows once, and a player under 16 is saved only after the parent confirmation', async () => {
    await seed();
    const { onSaved } = renderDialog();
    paste(LIST);
    fireEvent.click(screen.getByRole('button', { name: 'Zobraziť náhľad' }));
    await screen.findByText(/Riadkov: 4/);
    // Lucia Szabová is 9: without the parent's confirmation the server refuses her row.
    expect(screen.getByRole('region', { name: 'Náhľad riadkov' })).toHaveTextContent('Hráč má menej ako 16 rokov.');
    fireEvent.click(screen.getByRole('button', { name: 'Pokračovať' }));
    fireEvent.click(screen.getByRole('button', { name: 'Importovať 2 hráčov' }));
    expect(await screen.findByText(/Importovaných hráčov: 2/)).toBeInTheDocument();
    expect(onSaved).toHaveBeenCalledTimes(1);
    // The seeded player, the imported duplicate Mária (flagged) and Jozef: the 9-year-old and the bad age are not saved.
    const rows = await database.db.select().from(players);
    expect(rows.map((r) => r.name).sort()).toEqual(['Jozef Horváth', 'Mária Kováčová', 'Mária Kováčová']);
    expect(rows.filter((r) => r.isDuplicate)).toHaveLength(1);
  });

  it('REG-007 AC2: the parent confirmation lets the under-16 row in, and the server gives the same preview as the save', async () => {
    await seed();
    renderDialog();
    paste(LIST);
    fireEvent.click(screen.getByRole('button', { name: 'Zobraziť náhľad' }));
    await screen.findByText(/Riadkov: 4/);
    fireEvent.click(screen.getByRole('checkbox', { name: /Rodič alebo zákonný zástupca/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Zobraziť náhľad' }));
    expect(await screen.findByText('Riadkov: 4. V poriadku: 2. Možné duplicity: 1. Neplatné: 1. Pridá sa: 3.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('region', { name: 'Náhľad riadkov' })).not.toHaveTextContent('menej ako 16 rokov'));
  });
});
