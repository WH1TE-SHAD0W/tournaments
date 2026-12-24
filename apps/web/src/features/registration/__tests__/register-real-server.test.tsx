// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { Hono } from 'hono';
import type { createApp as CreateApp } from '../../../../../server/src/app';
import type { createTestDatabase as CreateTestDatabase } from '../../../../../server/src/lib/test-db';
import type { players as PlayersTable } from '../../../../../server/src/modules/registration/schema';

// The real form, the real typed client, the real server (createApp) and a real Postgres database.
// Only the Turnstile widget (a script from another site) and the router are replaced; the server's
// own check accepts the fake tokens in its test mode.

const mockNavigate = vi.fn();
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
// `t` must be one stable function: the form's effect depends on it.
const stableT = (key: string, options?: Record<string, unknown>) => (options ? `${key}${JSON.stringify(options)}` : key);
const translation = { t: stableT };
vi.mock('react-i18next', () => ({ useTranslation: () => translation }));

type Server = Awaited<ReturnType<typeof CreateTestDatabase>>;
let database: Server;
let app: ReturnType<typeof CreateApp>;
let players: typeof PlayersTable;
let rtl: typeof import('@testing-library/react');
let PlayerRegistration: typeof import('../PlayerRegistration').PlayerRegistration;
let resetPublicConfig: () => void;
let PERSONAL_LINK_STORAGE_KEY: string;
const fireEvent = new Proxy({}, { get: (_t, k) => (rtl.fireEvent as never)[k] }) as typeof import('@testing-library/react').fireEvent;
const screen = new Proxy({}, { get: (_t, k) => (rtl.screen as never)[k] }) as typeof import('@testing-library/react').screen;
const waitFor: typeof import('@testing-library/react').waitFor = (...a) => rtl.waitFor(...a);
const cleanup = () => rtl.cleanup();
const render = (ui: React.ReactElement) => rtl.render(ui);
let patchTournament: (id: string, body: unknown) => Response | Promise<Response>;
let tokensToIssue: string[] = [];
const requestIds: string[] = [];
const resetSpy = vi.fn();
let oldDbUrl: string | undefined;
let oldRateLimit: string | undefined;
// Set by a test to make the next answer of the server get lost on its way back to the form.
let configCalls = 0;
let failConfig = 0; // the next N requests for the settings get no answer
let sitekeysSeen: string[] = [];
let dropNextAnswer = false;
let droppedAnswerText = '';

function installTurnstile() {
  window.turnstile = {
    render: (_container, options) => {
      options.callback(tokensToIssue.shift() ?? 'valid-token');
      return 'widget-1';
    },
    remove: () => {},
    reset: (...args: unknown[]) => {
      resetSpy(...args);
      // A real widget hands out a fresh token on reset.
      issue(tokensToIssue.shift() ?? 'valid-token');
    },
  };
}
let issue: (token: string) => void = () => {};

function setup(tokens: string[]) {
  tokensToIssue = [...tokens];
  installTurnstile();
  const realRender = window.turnstile!.render;
  window.turnstile!.render = (container, options) => {
    sitekeysSeen.push(options.sitekey);
    issue = options.callback;
    return realRender(container, options);
  };
}

const TEST_SITE_KEY = '1x00000000000000000000AA';
function renderForm(options: { production?: boolean } = {}) {
  // The build flag cannot be stubbed here, so a production build is chosen by the prop the form takes.
  const view = render(<PlayerRegistration testSiteKey={options.production ? null : TEST_SITE_KEY} />);
  // Capture the callback the form gave to the widget so that reset() can deliver a new token.
  const original = window.turnstile!.render;
  void original;
  return view;
}

async function fillAndSubmit(name: string, age: string, sex: string) {
  // The site key arrives from the server first; the widget (and its token) comes after it.
  await waitFor(() => expect(sitekeysSeen.length).toBeGreaterThan(0));
  fireEvent.change(screen.getByLabelText(/nameLabel/), { target: { value: name } });
  fireEvent.change(screen.getByLabelText(/ageLabel/), { target: { value: age } });
  fireEvent.change(screen.getByLabelText(/sexLabel/), { target: { value: sex } });
  fireEvent.submit(document.querySelector('form')!);
}

describe('REG-002 AC4: the form registers people on the real server', () => {
  beforeAll(async () => {
    oldDbUrl = process.env.DATABASE_URL;
    // The limit this file proves is 20 per 10 minutes, room for its own registrations; say so, whatever the server's default is.
    oldRateLimit = process.env.REGISTRATION_RATE_LIMIT;
    process.env.REGISTRATION_RATE_LIMIT = '20';
    // The server's modules read `import.meta.url` and need plain node, so this file runs in the node
    // environment; the browser (jsdom) is set up afterwards for the form and Testing Library.
    const { createApp } = await import('../../../../../server/src/app');
    const { createTestDatabase } = await import('../../../../../server/src/lib/test-db');
    const { createTournamentRoutes } = await import('../../../../../server/src/modules/tournament/routes');
    const { getOrCreateTournament } = await import('../../../../../server/src/modules/tournament/service');
    ({ players } = await import('../../../../../server/src/modules/registration/schema'));
    database = await createTestDatabase();
    process.env.DATABASE_URL = database.connectionString;
    await getOrCreateTournament(database.db);
    app = createApp({ db: database.db });
    const admin = new Hono().route('/api/tournament', createTournamentRoutes(database.db));
    patchTournament = (id, body) =>
      admin.request('/api/tournament', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-request-id': id },
        body: JSON.stringify(body),
      });
    // REG-001 (#1226): no key; the window is the only gate.
    await patchTournament('req-open-form-test', { registrationAction: 'open', name: 'Rally Košice', venue: 'Košice' });

    const jsdomName: string = 'jsdom';
    const { JSDOM } = (await import(jsdomName)) as { JSDOM: new (html: string, options: object) => { window: Record<string, unknown> } };
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
      url: 'http://localhost/register',
      pretendToBeVisual: true,
    });
    for (const name of ['window', 'document', 'navigator', 'localStorage', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'HTMLInputElement', 'HTMLSelectElement', 'HTMLFormElement', 'MutationObserver', 'getComputedStyle']) {
      Object.defineProperty(globalThis, name, { value: dom.window[name], configurable: true, writable: true });
    }
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    rtl = await import('@testing-library/react');
    rtl.configure({ asyncUtilTimeout: 15_000 }); // the first request to a cold server is slow
    ({ PlayerRegistration } = await import('../PlayerRegistration'));
    ({ resetPublicConfig } = await import('@/lib/public-config'));
    ({ PERSONAL_LINK_STORAGE_KEY } = await import('@/lib/personal-link'));

    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      // The page also asks the public tournament route (the real router, not a copy of it).
      if (url.startsWith('/api/public/tournament')) return app.request(url, init);
      if (url.startsWith('/api/config')) {
        configCalls += 1;
        if (failConfig > 0) {
          failConfig -= 1;
          throw new TypeError('Failed to fetch');
        }
        return app.request(url, init);
      }
      if (!url.startsWith('/api/register')) return new Response('{}', { status: 404 });
      const headers = new Headers(init?.headers);
      const id = headers.get('x-request-id');
      if (id) requestIds.push(id);
      const answer = await app.request(url, { ...init, headers });
      if (dropNextAnswer && init?.method === 'POST') {
        // The server did the work, but the answer never arrives.
        dropNextAnswer = false;
        droppedAnswerText = await answer.text();
        throw new TypeError('Failed to fetch');
      }
      return answer;
    });
  }, 60_000);

  afterAll(async () => {
    vi.unstubAllGlobals();
    if (oldDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = oldDbUrl;
    if (oldRateLimit === undefined) delete process.env.REGISTRATION_RATE_LIMIT;
    else process.env.REGISTRATION_RATE_LIMIT = oldRateLimit;
    await database.cleanup();
  });

  afterEach(() => {
    cleanup();
    mockNavigate.mockClear();
    resetSpy.mockClear();
    localStorage.clear();
    resetPublicConfig(); // the settings are loaded once per page; every test is a new page
    vi.unstubAllEnvs();
    delete process.env.TURNSTILE_SITE_KEY;
    configCalls = 0;
    failConfig = 0;
    sitekeysSeen = [];
  });


  it('PLT-002 AC3: the form takes its Turnstile site key from the real server, and the answer holds only the three settings', async () => {
    process.env.TURNSTILE_SITE_KEY = 'made-up-site-key-from-server';
    const answer = await app.request('/api/config');
    expect(answer.status).toBe(200);
    expect(Object.keys((await answer.json()) as object).sort()).toEqual(['release', 'sentryDsn', 'turnstileSiteKey']);

    setup(['valid-token']);
    renderForm();
    await waitFor(() => expect(sitekeysSeen).toEqual(['made-up-site-key-from-server']));
    await fillAndSubmit('Eva Baláková', '30', 'Žena');
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/register/confirmation', params: { tournamentId: '' } }));
    // The later tests count their own rows: this test's player is removed again.
    await database.db.delete(players);
  }, 30_000);

  it('PLT-002 AC3: a production build without a key never uses the test key; it says so and tries again on request', async () => {
    setup(['valid-token']);
    renderForm({ production: true });
    await waitFor(() => expect(screen.getByText('notSetUpText')).toBeTruthy());
    expect(sitekeysSeen).toEqual([]);
    expect((document.querySelector('.registration-submit') as HTMLButtonElement).disabled).toBe(true);
    expect(document.body.innerHTML).not.toContain('1x00000000000000000000AA');

    process.env.TURNSTILE_SITE_KEY = 'made-up-site-key-set-later';
    // The page keeps the answer it got ("not set up") until the next try, which asks again.
    fireEvent.click(screen.getByText('tryAgainBtn'));
    await waitFor(() => expect(sitekeysSeen).toEqual(['made-up-site-key-set-later']));
    expect((document.querySelector('.registration-submit') as HTMLButtonElement).disabled).toBe(false);
  }, 30_000);

  it('PLT-002 AC3: when the request for the settings fails, the form says registration is not ready; then it works', async () => {
    process.env.TURNSTILE_SITE_KEY = 'made-up-site-key-after-retry';
    failConfig = 1;
    setup(['valid-token']);
    renderForm({ production: true });
    await waitFor(() => expect(screen.getByText('notReadyText')).toBeTruthy());
    expect(sitekeysSeen).toEqual([]);
    expect((document.querySelector('.registration-submit') as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByText('tryAgainBtn'));
    await waitFor(() => expect(sitekeysSeen).toEqual(['made-up-site-key-after-retry']));
    expect(configCalls).toBe(2);
    await fillAndSubmit('Ján Novák', '41', 'Muž');
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/register/confirmation', params: { tournamentId: '' } }));
    await database.db.delete(players);
  }, 30_000);

  it('REG-002 AC4: registers one player through the form and stores the personal link', async () => {
    setup(['valid-token']);
    renderForm();
    await fillAndSubmit('Jakub Kováč', '25', 'Muž');

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/register/confirmation', params: { tournamentId: '' } }));
    expect(localStorage.getItem(PERSONAL_LINK_STORAGE_KEY)).toMatch(/^\/player\?token=.+/);
    const rows = await database.db.select().from(players);
    expect(rows.map((r) => r.name)).toEqual(['Jakub Kováč']);
    expect(resetSpy).not.toHaveBeenCalled();
  }, 30_000);

  it('REG-002 AC3: a refused check keeps what was typed, renews the token, and the corrected try succeeds', async () => {
    setup(['bad-token', 'valid-token']);
    renderForm();
    await fillAndSubmit('Mária Horváthová', '31', 'Žena');

    await waitFor(() => expect(screen.getByText('errors.turnstileFailed')).toBeTruthy());
    expect((screen.getByLabelText(/nameLabel/) as HTMLInputElement).value).toBe('Mária Horváthová');
    expect((screen.getByLabelText(/ageLabel/) as HTMLInputElement).value).toBe('31');
    expect(resetSpy).toHaveBeenCalledTimes(1);
    expect(mockNavigate).not.toHaveBeenCalled();

    fireEvent.submit(document.querySelector('form')!);
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/register/confirmation', params: { tournamentId: '' } }));

    // The refusal and the success are two attempts with two request ids.
    const [refusedId, retryId] = requestIds.slice(-2);
    expect(refusedId).not.toBe(retryId);
    const rows = await database.db.select().from(players);
    expect(rows.map((r) => r.name).sort()).toEqual(['Jakub Kováč', 'Mária Horváthová']);
  }, 30_000);

  it('REG-002 AC1: a second person on the same phone is registered as a new player', async () => {
    setup(['valid-token']);
    renderForm();
    await fillAndSubmit('Peter Novák', '40', 'Muž');

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/register/confirmation', params: { tournamentId: '' } }));
    const rows = await database.db.select().from(players);
    expect(rows.map((r) => r.name).sort()).toEqual(['Jakub Kováč', 'Mária Horváthová', 'Peter Novák']);
  }, 30_000);

  it('REG-002 AC2: the form shows the name and place the server gives on its public route', async () => {
    setup(['valid-token']);
    renderForm();
    await waitFor(() => expect(screen.getAllByText(/Rally Košice/).length).toBeGreaterThan(0));
    expect(screen.getByText('Košice')).toBeTruthy();
  }, 30_000);

  it('REG-002 AC1: with the contact fields off the form does not show them', async () => {
    setup(['valid-token']);
    renderForm();
    await waitFor(() => expect(requestIds.length).toBeGreaterThan(0));
    await fillAndSubmit('Ľubomír Sloboda', '29', 'Muž');
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/register/confirmation', params: { tournamentId: '' } }));
    expect(screen.queryByLabelText(/phoneLabel/)).toBeNull();
    expect(screen.queryByLabelText(/emailLabel/)).toBeNull();
    const row = (await database.db.select().from(players)).find((r) => r.name === 'Ľubomír Sloboda');
    expect(row?.phone ?? null).toBeNull();
    expect(row?.email ?? null).toBeNull();
  }, 30_000);

  it('REG-002 AC1: with the contact fields on the form shows them, the server stores them, and the browser storage holds none of them', async () => {
    const enabled = await patchTournament('req-contact-on', { settings: { phoneEnabled: true, emailEnabled: true } });
    expect(enabled.status).toBe(200);
    setup(['valid-token']);
    renderForm();
    await screen.findByLabelText(/phoneLabel/);
    fireEvent.change(screen.getByLabelText(/phoneLabel/), { target: { value: '+421 900 123 456' } });
    fireEvent.change(screen.getByLabelText(/emailLabel/), { target: { value: 'dana.kovacova@example.test' } });
    await fillAndSubmit('Dana Kováčová', '33', 'Žena');
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/register/confirmation', params: { tournamentId: '' } }));
    const row = (await database.db.select().from(players)).find((r) => r.name === 'Dana Kováčová');
    expect(row?.phone).toBe('+421 900 123 456');
    expect(row?.email).toBe('dana.kovacova@example.test');
    expect(JSON.stringify(Object.entries(localStorage))).not.toContain('example.test');
    expect(JSON.stringify(Object.entries(localStorage))).not.toContain('900 123');
  }, 30_000);

  it('REG-002 AC4: a lost answer does not make one person two: the retry gives one row and the same link', async () => {
    setup(['valid-token']);
    renderForm();
    dropNextAnswer = true;
    await fillAndSubmit('Katarína Šimková', '35', 'Žena');

    await waitFor(() => expect(screen.getByText('errors.connectionError')).toBeTruthy());
    expect(mockNavigate).not.toHaveBeenCalled();
    const lostToken = (JSON.parse(droppedAnswerText) as { personalToken: string }).personalToken;
    expect((await database.db.select().from(players)).filter((r) => r.name === 'Katarína Šimková')).toHaveLength(1);

    fireEvent.submit(document.querySelector('form')!);
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/register/confirmation', params: { tournamentId: '' } }));
    const rows = (await database.db.select().from(players)).filter((r) => r.name === 'Katarína Šimková');
    expect(rows).toHaveLength(1);
    // The server replayed the first answer: the link is the one of the lost answer.
    expect(localStorage.getItem(PERSONAL_LINK_STORAGE_KEY)).toBe(`/player?token=${encodeURIComponent(lostToken)}`);
    const [firstId, retryId] = requestIds.slice(-2);
    expect(retryId).toBe(firstId);
  }, 30_000);

  it('REG-008 AC1, AC2: a nickname another player uses is refused at its box; a free one is stored with the real name hidden', async () => {
    setup(['valid-token']);
    renderForm();
    fireEvent.click(screen.getByLabelText('showNameLabel'));
    // "Peter Novák" is a player's real name; case and accents make no difference.
    fireEvent.change(screen.getByLabelText(/nickname\.label/), { target: { value: 'peter novak' } });
    await fillAndSubmit('Martin Tóth', '27', 'Muž');
    await waitFor(() => expect(screen.getByText('errors.nicknameTaken')).toBeTruthy());
    expect(mockNavigate).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/nickname\.label/), { target: { value: ' Maťo  7 ' } });
    fireEvent.submit(document.querySelector('form')!);
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled());
    const row = (await database.db.select().from(players)).find((r) => r.name === 'Martin Tóth');
    expect(row).toMatchObject({ showName: false, nickname: 'Maťo 7' });
    expect((await import('@/lib/registration-handover')).getHandedOverPublicName()).toEqual({ name: 'Maťo 7', isNickname: true });
  }, 30_000);

  it('REG-002 AC4: over the limit the form says to try again later with the waiting time and keeps the input', async () => {
    // Use up what is left of the allowance of this address, however many earlier tests used (20 per
    // 10 minutes, set at the top of this file); stop at the first refusal.
    let refused = false;
    for (let i = 0; i < 700 && !refused; i += 1) {
      const res = await app.request('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': `req-fill-${i}` },
        body: '{}',
      });
      refused = res.status === 429;
    }
    expect(refused).toBe(true);
    setup(['valid-token']);
    renderForm();
    await fillAndSubmit('Eva Kováčová', '22', 'Žena');

    await waitFor(() => expect(screen.getByText(/errors\.rateLimited(Seconds|Minutes)/)).toBeTruthy());
    expect(screen.getByText(/errors\.rateLimitedMinutes\{"minutes":\d+\}/)).toBeTruthy();
    expect((screen.getByLabelText(/nameLabel/) as HTMLInputElement).value).toBe('Eva Kováčová');
    // A 429 is refused before the check is used: the token is kept and the same request is repeated.
    expect(resetSpy).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
    const before = requestIds.length;
    fireEvent.submit(document.querySelector('form')!);
    await waitFor(() => expect(requestIds.length).toBe(before + 1));
    expect(requestIds[before]).toBe(requestIds[before - 1]);
  }, 30_000);
});

describe('REG-002 AC4: lost connection', () => {
  it('REG-002 AC4: after a lost connection the same attempt is sent again with the same id and the token is kept', async () => {
    const seen: string[] = [];
    let calls = 0;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      // The settings at start come from the real route; the answers to the form's questions are stubbed here.
      if (String(input).includes('/api/config')) return app.request(String(input), init);
      if (!String(input).includes('/api/register')) return new Response('{}', { status: 404 });
      // The form's question about the optional fields (a GET) is not an attempt to register.
      if (init?.method !== 'POST') return new Response(JSON.stringify({ open: true, fields: { phone: false, email: false } }), { status: 200 });
      calls += 1;
      seen.push(new Headers(init?.headers).get('x-request-id') ?? '');
      if (calls === 1) throw new TypeError('Failed to fetch');
      return new Response(JSON.stringify({ personalToken: 'test-token-not-real' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    setup(['valid-token']);
    renderForm();
    await fillAndSubmit('Zuzana Mrázová', '28', 'Žena');
    await waitFor(() => expect(screen.getByText('errors.connectionError')).toBeTruthy());
    expect((screen.getByLabelText(/nameLabel/) as HTMLInputElement).value).toBe('Zuzana Mrázová');
    expect(resetSpy).not.toHaveBeenCalled();

    fireEvent.submit(document.querySelector('form')!);
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/register/confirmation', params: { tournamentId: '' } }));
    expect(seen).toHaveLength(2);
    expect(seen[0]).toBe(seen[1]);
    cleanup();
    vi.unstubAllGlobals();
  }, 30_000);
});
