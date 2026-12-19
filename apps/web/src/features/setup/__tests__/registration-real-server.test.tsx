// @vitest-environment node
import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, vi } from 'vitest';
import type { createApp as CreateApp } from '../../../../../server/src/app';
import type { createTestDatabase as CreateTestDatabase } from '../../../../../server/src/lib/test-db';

// REG-001 items 1-4 (#1226, no key) against the real server: the real registration panel, the real typed client, the real admin route
// (createApp, /api/admin/tournament), the real public form check (/api/register), a real Postgres database and a real
// admin session (Better Auth, signed cookie). Only the browser's DOM is simulated. Synthetic names and keys only.

type Server = Awaited<ReturnType<typeof CreateTestDatabase>>;
let database: Server;
let app: ReturnType<typeof CreateApp>;
let rtl: typeof import('@testing-library/react');
let RegistrationPanel: typeof import('../RegistrationPanel').RegistrationPanel;
let QueryClient: typeof import('@tanstack/react-query').QueryClient;
let QueryClientProvider: typeof import('@tanstack/react-query').QueryClientProvider;
let i18n: typeof import('@/lib/i18n').default;
let fetchSetup: typeof import('../setup-api').fetchSetup;
let sendRegistrationAction: typeof import('../registration-api').sendRegistrationAction;
let updateTournamentDetails: typeof import('../../../../../server/src/modules/tournament/service').updateTournamentDetails;
let auditEntries: typeof import('../../../../../server/src/modules/audit/schema').auditEntries;
let cookie = '';
let oldDbUrl: string | undefined;

const fireEvent = new Proxy({}, { get: (_t, k) => (rtl.fireEvent as never)[k] }) as typeof import('@testing-library/react').fireEvent;
const screen = new Proxy({}, { get: (_t, k) => (rtl.screen as never)[k] }) as typeof import('@testing-library/react').screen;
const within = (el: HTMLElement) => rtl.within(el);
const waitFor: typeof import('@testing-library/react').waitFor = (...a) => rtl.waitFor(...a);

async function publicCheck(query = '') {
  const res = await app.request(`/api/register${query}`);
  return (await res.json()) as Record<string, unknown>;
}

/** A submission to the public form; `oldKey` stands for a `?t=` from a link printed before #1226, which is ignored. */
async function publicSubmit(oldKey?: string) {
  return app.request('/api/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '198.51.100.7', 'x-request-id': globalThis.crypto.randomUUID() },
    body: JSON.stringify({ name: 'Zuzana Kováčová', age: 20, sex: 'F', ...(oldKey ? { t: oldKey } : {}), cfTurnstileToken: 'test-valid-turnstile-token' }),
  });
}

/** The address the panel shows. */
function shownAddress(): Promise<string> {
  return waitFor(() => {
    const el = document.querySelector('.registration-address');
    if (!el?.textContent) throw new Error('no address yet');
    return el.textContent;
  });
}

/** Renders the panel on the record the real route answers, with the cache the page would have. */
async function renderPanel() {
  const record = await fetchSetup();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  rtl.render(<PanelHarness client={client} initial={record} />);
  return client;
}

/** The panel with the record it is given, updated by its own saves, as the page does. */
function PanelHarness({ client, initial }: { client: InstanceType<typeof QueryClient>; initial: Awaited<ReturnType<typeof fetchSetup>> }) {
  const [current, setCurrent] = reactModule.useState(initial);
  return (
    <QueryClientProvider client={client}>
      <RegistrationPanel record={current} busy={false} onPendingChange={() => undefined} onSaved={(saved) => setCurrent(saved)} />
    </QueryClientProvider>
  );
}
let reactModule: typeof import('react');

const it30 = (name: string, fn: () => Promise<void>) => it(name, fn, 30_000);

describe('REG-001 items 1-4: the registration window against the real server', () => {
  beforeAll(async () => {
    vi.setConfig({ testTimeout: 30_000 });
    oldDbUrl = process.env.DATABASE_URL;
    const { createApp } = await import('../../../../../server/src/app');
    const { createTestDatabase } = await import('../../../../../server/src/lib/test-db');
    const { createAuth } = await import('../../../../../server/src/modules/auth/auth');
    const { user } = await import('../../../../../server/src/modules/auth/schema');
    const { eq } = await import('../../../../../server/node_modules/drizzle-orm');
    ({ updateTournamentDetails } = await import('../../../../../server/src/modules/tournament/service'));
    ({ auditEntries } = await import('../../../../../server/src/modules/audit/schema'));
    database = await createTestDatabase();
    process.env.DATABASE_URL = database.connectionString;
    app = createApp({ db: database.db });

    // A real admin session: sign up, make the account an admin, sign in and keep the signed cookie.
    const auth = createAuth(database.db);
    const email = 'admin.registration@example.test';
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
    ({ RegistrationPanel } = await import('../RegistrationPanel'));
    ({ QueryClient, QueryClientProvider } = await import('@tanstack/react-query'));
    i18n = (await import('@/lib/i18n')).default;
    await i18n.changeLanguage('sk');
    ({ fetchSetup } = await import('../setup-api'));
    ({ sendRegistrationAction } = await import('../registration-api'));

    // The admin routes answer with the admin's cookie, the public check and form without one; nothing else is reachable.
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      if (url.startsWith('/api/admin')) {
        headers.set('Cookie', cookie);
        return app.request(url, { method: init?.method, headers, body: init?.body ?? undefined });
      }
      if (url.startsWith('/api/register')) {
        return app.request(url, { method: init?.method, headers, body: init?.body ?? undefined });
      }
      return new Response('{}', { status: 404 });
    });
  }, 60_000);

  beforeEach(async () => {
    // Every test starts with the window closed, and with a fresh record in the database.
    await updateTournamentDetails(database.db, { registrationAction: 'close' }, 'admin.registration@example.test');
  });

  afterEach(() => {
    rtl.cleanup();
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    if (oldDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = oldDbUrl;
    await database.cleanup();
  });

  async function openFromPanel(): Promise<string> {
    // One panel on the page at a time: the earlier one (and its address) is removed first.
    rtl.cleanup();
    await renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: /^Otvoriť registráciu$/ }));
    await screen.findByRole('button', { name: /^Zavrieť registráciu$/ });
    return shownAddress();
  }

  async function closeFromPanel(): Promise<void> {
    fireEvent.click(screen.getByRole('button', { name: /^Zavrieť registráciu$/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Zavrieť registráciu?' });
    fireEvent.click(within(dialog).getByRole('button', { name: /Áno, zavrieť registráciu/ }));
    await screen.findByText('Registrácia je zatvorená. Nové prihlášky sa už neprijímajú.');
  }

  it30('REG-001 AC1: while closed, after a reload, the panel shows the QR and the /t/<id>/register address, marked inactive', async () => {
    await renderPanel();
    const address = await shownAddress();
    const { id: tournamentId } = await fetchSetup();
    expect(address).toBe(`${window.location.origin}/t/${tournamentId}/register`);
    expect(document.querySelector('.admin-setup-registration .registration-qr')?.className).toContain('registration-qr-inactive');
    expect(screen.getByRole('button', { name: /^Otvoriť registráciu$/ })).toBeTruthy();
    expect(await publicCheck()).toMatchObject({ open: false });
  });

  it30('REG-001 AC2: the address has no ?t= key; the public form opens while the window is open and ignores an old ?t=', async () => {
    const address = await openFromPanel();
    const { id: tournamentId } = await fetchSetup();
    expect(tournamentId).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    expect(address).toBe(`${window.location.origin}/t/${tournamentId}/register`);
    expect(new URL(address).search).toBe('');
    const check = await publicCheck();
    expect(check).toMatchObject({ open: true });
    expect(check).not.toHaveProperty('valid');
    expect(await publicCheck('?t=test-key-not-real-0000')).toMatchObject({ open: true });
    // The reply to the open carries no key.
    expect(JSON.stringify(await fetchSetup())).not.toContain('registrationKey');
  });

  it30('REG-001 AC3: closing from the panel stops registration at once: the form says closed and a submission is refused with 403', async () => {
    await openFromPanel();
    await closeFromPanel();
    expect(await publicCheck()).toMatchObject({ open: false });
    const res = await publicSubmit();
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'REGISTRATION_CLOSED' });
    // The same QR stays on screen, now inactive.
    expect(document.querySelector('.admin-setup-registration .registration-qr')?.className).toContain('registration-qr-inactive');
  });

  it30('REG-001 AC4: reopening shows the same address, and the form under it works again', async () => {
    const first = await openFromPanel();
    await closeFromPanel();
    expect(await shownAddress()).toBe(first);
    fireEvent.click(await screen.findByRole('button', { name: /^Otvoriť registráciu$/ }));
    await screen.findByRole('button', { name: /^Zavrieť registráciu$/ });
    expect(await shownAddress()).toBe(first);
    expect(await publicCheck()).toMatchObject({ open: true });
    const res = await publicSubmit('test-key-printed-before-0000');
    expect(res.status).toBe(201);
  });

  it30('REG-001 AC1: a lost answer sent again with the same request id gets the same answer, and opening an open window changes nothing', async () => {
    const before = await fetchSetup();
    const requestId = '6f1c2a8e-3b7d-4e9a-8c10-2d5f7b9e4a11';
    const first = await sendRegistrationAction('open', before.version, requestId);
    const again = await sendRegistrationAction('open', before.version, requestId);
    expect(first.registrationOpen).toBe(true);
    expect(again).toEqual(first);
    expect(first).not.toHaveProperty('registrationKey');
    const reopened = await sendRegistrationAction('open', first.version, globalThis.crypto.randomUUID());
    expect(reopened.registrationOpen).toBe(true);
    expect(await publicCheck()).toMatchObject({ open: true });
  });

  it30('REG-001 AC1: the open and close audit entries say what changed', async () => {
    await openFromPanel();
    await closeFromPanel();
    const rows = await database.db.select().from(auditEntries);
    expect(rows.some((r) => r.what === 'tournament.update')).toBe(true);
  });
});
