// @vitest-environment node
import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, vi } from 'vitest';
import type { createApp as CreateApp } from '../../../../../server/src/app';
import type { createTestDatabase as CreateTestDatabase } from '../../../../../server/src/lib/test-db';

// ADM-002 item 2 against the real server: the real lifecycle panel, the real typed client, the real admin routes (createApp,
// /api/admin/tournament/start and /complete), a real Postgres database and a real admin session (Better Auth, signed cookie).
// Only the browser's DOM is simulated. Synthetic names only.

type Server = Awaited<ReturnType<typeof CreateTestDatabase>>;
let database: Server;
let app: ReturnType<typeof CreateApp>;
let rtl: typeof import('@testing-library/react');
let reactModule: typeof import('react');
let LifecyclePanel: typeof import('../LifecyclePanel').LifecyclePanel;
let QueryClient: typeof import('@tanstack/react-query').QueryClient;
let QueryClientProvider: typeof import('@tanstack/react-query').QueryClientProvider;
let i18n: typeof import('@/lib/i18n').default;
let fetchSetup: typeof import('../setup-api').fetchSetup;
let startTournament: typeof import('../lifecycle-api').startTournament;
let completeTournament: typeof import('../lifecycle-api').completeTournament;
let sendRegistrationAction: typeof import('../registration-api').sendRegistrationAction;
let updateTournamentDetails: typeof import('../../../../../server/src/modules/tournament/service').updateTournamentDetails;
let tournaments: typeof import('../../../../../server/src/modules/tournament/schema').tournaments;
let auditEntries: typeof import('../../../../../server/src/modules/audit/schema').auditEntries;
let eq: typeof import('../../../../../server/node_modules/drizzle-orm').eq;
/** The stored tournament's id, read in the query itself (generated since #1024). */
let theTournamentId: typeof import('../../../../../server/src/lib/test-tournament').theTournamentId;
let db: Server['db'];
let cookie = '';
let oldDbUrl: string | undefined;

const screen = new Proxy({}, { get: (_t, k) => (rtl.screen as never)[k] }) as typeof import('@testing-library/react').screen;
const fireEvent = new Proxy({}, { get: (_t, k) => (rtl.fireEvent as never)[k] }) as typeof import('@testing-library/react').fireEvent;
const waitFor: typeof import('@testing-library/react').waitFor = (...a) => rtl.waitFor(...a);
/** Waits until the dialog has read the record and the confirm is on, then presses it. */
const confirmNow = async (name: RegExp) => {
  await waitFor(() => expect((button(name) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(button(name));
};
const button = (name: RegExp) => screen.getByRole('button', { name });
const notice = () => document.querySelector('.admin-notice') as HTMLElement | null;

/** The panel on the page: it holds the record it is given and takes the server's answers, as the setup screen does. */
function PanelHarness({ client, initial }: { client: InstanceType<typeof QueryClient>; initial: Awaited<ReturnType<typeof fetchSetup>> }) {
  const [current, setCurrent] = reactModule.useState(initial);
  return (
    <QueryClientProvider client={client}>
      <LifecyclePanel record={current} busy={false} onPendingChange={() => undefined} onSaved={(saved) => setCurrent(saved)} />
    </QueryClientProvider>
  );
}

/** A screen (one admin's tab) on the record the real route answers now. */
async function renderScreen() {
  const record = await fetchSetup();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  rtl.render(<PanelHarness client={client} initial={record} />);
  return client;
}

async function statusInDb(): Promise<string> {
  const [row] = await db.select().from(tournaments).where(eq(tournaments.id, theTournamentId)).limit(1);
  return row.status;
}

async function auditCount(what: string): Promise<number> {
  const rows = await db.select().from(auditEntries).where(eq(auditEntries.what, what));
  return rows.length;
}

/** The audit entries this test wrote: the database is shared by the file, so counts are taken from a baseline set before each test. */
const baseline = new Map<string, number>();
async function auditSince(what: string): Promise<number> {
  return (await auditCount(what)) - (baseline.get(what) ?? 0);
}

const it30 = (name: string, fn: () => Promise<void>) => it(name, fn, 30_000);

describe('ADM-002 AC2: the tournament lifecycle against the real server', () => {
  beforeAll(async () => {
    vi.setConfig({ testTimeout: 30_000 });
    oldDbUrl = process.env.DATABASE_URL;
    const { createApp } = await import('../../../../../server/src/app');
    const { createTestDatabase } = await import('../../../../../server/src/lib/test-db');
    const { createAuth } = await import('../../../../../server/src/modules/auth/auth');
    const { user } = await import('../../../../../server/src/modules/auth/schema');
    ({ eq } = await import('../../../../../server/node_modules/drizzle-orm'));
    ({ updateTournamentDetails } = await import('../../../../../server/src/modules/tournament/service'));
    ({ tournaments } = await import('../../../../../server/src/modules/tournament/schema'));
    ({ theTournamentId } = await import('../../../../../server/src/lib/test-tournament'));
    ({ auditEntries } = await import('../../../../../server/src/modules/audit/schema'));
    database = await createTestDatabase();
    db = database.db;
    process.env.DATABASE_URL = database.connectionString;
    app = createApp({ db: database.db });

    // A real admin session: sign up, make the account an admin, sign in and keep the signed cookie.
    const auth = createAuth(database.db);
    const email = 'admin.lifecycle@example.test';
    await auth.api.signUpEmail({ body: { email, password: 'Password123!', name: 'Správca Test' }, asResponse: false });
    await database.db.update(user).set({ role: 'platform_admin', emailVerified: true }).where(eq(user.email, email));
    const signin = await auth.api.signInEmail({ body: { email, password: 'Password123!' }, asResponse: true });
    cookie = (signin.headers.get('set-cookie') || '').split(';')[0];
    expect(cookie).not.toBe('');

    const jsdomName: string = 'jsdom';
    const { JSDOM } = (await import(jsdomName)) as { JSDOM: new (html: string, options: object) => { window: Record<string, unknown> } };
    const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/admin', pretendToBeVisual: true });
    for (const name of ['window', 'document', 'navigator', 'localStorage', 'sessionStorage', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'HTMLInputElement', 'HTMLFormElement', 'MutationObserver', 'getComputedStyle']) {
      Object.defineProperty(globalThis, name, { value: dom.window[name], configurable: true, writable: true });
    }
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    rtl = await import('@testing-library/react');
    rtl.configure({ asyncUtilTimeout: 15_000 });
    reactModule = await import('react');
    ({ LifecyclePanel } = await import('../LifecyclePanel'));
    ({ QueryClient, QueryClientProvider } = await import('@tanstack/react-query'));
    i18n = (await import('@/lib/i18n')).default;
    await i18n.changeLanguage('sk');
    ({ fetchSetup } = await import('../setup-api'));
    ({ startTournament, completeTournament } = await import('../lifecycle-api'));
    ({ sendRegistrationAction } = await import('../registration-api'));

    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      if (url.startsWith('/api/admin')) {
        headers.set('Cookie', cookie);
        return app.request(url, { method: init?.method, headers, body: init?.body ?? undefined });
      }
      return new Response('{}', { status: 404 });
    });
  }, 60_000);

  beforeEach(async () => {
    // Every test starts with a draft tournament and the window closed. The status is set directly: no route moves it back.
    await updateTournamentDetails(db, { registrationAction: 'close' }, 'admin.lifecycle@example.test');
    await db.update(tournaments).set({ status: 'Draft' }).where(eq(tournaments.id, theTournamentId));
    for (const what of ['tournament.start', 'tournament.complete']) baseline.set(what, await auditCount(what));
  });

  afterEach(() => {
    rtl.cleanup();
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    process.env.DATABASE_URL = oldDbUrl;
    await database?.cleanup();
  });

  it30('ADM-002 AC2: start moves Draft to Running on the server, writes one audit entry, and the screen shows Prebieha', async () => {
    const client = await renderScreen();
    expect(client).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: /^Spustiť turnaj$/ }));
    await confirmNow(/^Áno, spustiť turnaj$/);
    expect(await screen.findByText('Stav: Prebieha')).toBeTruthy();
    expect(await statusInDb()).toBe('Running');
    expect(await auditSince('tournament.start')).toBe(1);
    expect(notice()?.textContent).toBe('Turnaj je spustený. Stav: „Prebieha“.');
  });

  it30('ADM-002 AC2: complete moves Running to Completed, and the open registration window stays open (nothing is gated on the status)', async () => {
    await db.update(tournaments).set({ status: 'Running' }).where(eq(tournaments.id, theTournamentId));
    const opened = await sendRegistrationAction('open', (await fetchSetup()).version, globalThis.crypto.randomUUID());
    expect(opened.registrationOpen).toBe(true);
    const client = await renderScreen();
    expect(client).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: /^Ukončiť turnaj$/ }));
    await confirmNow(/^Áno, ukončiť turnaj$/);
    expect(await screen.findByText('Stav: Ukončený')).toBeTruthy();
    expect(await statusInDb()).toBe('Completed');
    expect(await auditSince('tournament.complete')).toBe(1);
    const after = await fetchSetup();
    expect(after.status).toBe('Completed');
    expect(after.registrationOpen).toBe(true);
  });

  it30('ADM-002 AC2: refused twice: a start on a running tournament and a complete on a draft are both refused with INVALID_STATE and change nothing', async () => {
    await db.update(tournaments).set({ status: 'Running' }).where(eq(tournaments.id, theTournamentId));
    await expect(startTournament(globalThis.crypto.randomUUID())).rejects.toMatchObject({ status: 400, code: 'INVALID_STATE' });
    await db.update(tournaments).set({ status: 'Draft' }).where(eq(tournaments.id, theTournamentId));
    await expect(completeTournament(globalThis.crypto.randomUUID())).rejects.toMatchObject({ status: 400, code: 'INVALID_STATE' });
    expect(await statusInDb()).toBe('Draft');
    expect(await auditSince('tournament.start')).toBe(0);
    expect(await auditSince('tournament.complete')).toBe(0);
  });

  it30('ADM-002 AC2: two admins: the second screen, still showing the draft, is refused, reads the record again and says another admin started it', async () => {
    const first = await renderScreen();
    const second = await renderScreen();
    expect(first && second).toBeTruthy();
    const [startFirst, startSecond] = await screen.findAllByRole('button', { name: /^Spustiť turnaj$/ });
    fireEvent.click(startFirst);
    await confirmNow(/^Áno, spustiť turnaj$/);
    await waitFor(() => expect(screen.getAllByText('Stav: Prebieha')).toHaveLength(1));
    // The second screen was not updated: its dialog reads the record before it asks, says the tournament is started and sends nothing.
    fireEvent.click(startSecond);
    expect(await screen.findByText('Turnaj už spustil iný správca.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await auditSince('tournament.start')).toBe(1);
    expect(await statusInDb()).toBe('Running');
  });
});
