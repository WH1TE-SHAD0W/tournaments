// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { PlayersScreen } from '../PlayersScreen';
import { divisionOptionsKey } from '../players-api';

/** A player as the admin answer carries it (the contact fields and the hash included). */
type FakePlayer = {
  id: string;
  name: string;
  age: number | null;
  sex: string | null;
  phone: string | null;
  email: string | null;
  personalTokenHash: string;
  status: string;
  source: string;
  divisionId: string | null;
  divisionManual: boolean;
  phase?: number;
  isDuplicate: boolean;
  createdAt: string;
  updatedAt: string;
};

// Synthetic players (Slovak sample names, docs/05-slovak.md). The answer carries contact fields and a token hash on
// purpose: the list must not show them (ADM-003 AC1).
const PLAYERS: FakePlayer[] = [
  { id: 'p1', name: 'Mária Kováčová', age: 34, sex: 'F', phone: '+421 900 000 001', email: 'maria@example.test', personalTokenHash: 'hash-not-real', status: 'active', source: 'qr', divisionId: 'd1', divisionManual: false, isDuplicate: false, createdAt: '2026-12-01', updatedAt: '2026-12-01' },
  { id: 'p2', name: 'Peter Novák', age: null, sex: null, phone: null, email: null, personalTokenHash: 'hash-not-real', status: 'pending', source: 'admin', divisionId: null, divisionManual: false, isDuplicate: false, createdAt: '2026-12-01', updatedAt: '2026-12-01' },
  { id: 'p3', name: 'Ján Varga', age: 12, sex: 'M', phone: null, email: null, personalTokenHash: 'hash-not-real', status: 'waitlist', source: 'qr', divisionId: 'd2', divisionManual: true, phase: 2, isDuplicate: false, createdAt: '2026-12-01', updatedAt: '2026-12-01' },
];
const DIVISIONS = [
  { id: 'd1', name: 'Muži 18–35', stage: 'groups' },
  { id: 'd2', name: 'Deti do 18', stage: 'groups' },
];

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Lower case without diacritics, as the server's unaccent search compares names (I18N-006). */
const fold = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

type Handler = (url: URL) => Response | Promise<Response>;

/** One request the screen sent to the fake server: method, path, query keys, JSON body, request id. */
interface Call {
  method: string;
  url: URL;
  body: Record<string, unknown> | null;
  requestId: string | null;
}

/**
 * Fake server: the admin players list (filtered by `q` and `divisionId` as the server does), its add and edit
 * routes (over a mutable copy of the players, so a refresh shows what was saved) and the public tournament.
 */
function fakeServer(opts: { players?: FakePlayer[]; playersHandler?: Handler; divisionsStatus?: number; divisionsFailAfterFirst?: boolean; writeStatus?: number; writeBody?: unknown; patchStatus?: number; patchBody?: unknown; networkFailOnce?: boolean; duplicate?: boolean; createdStatus?: string; gate?: Promise<void>; patchRefusals?: number[] } = {}) {
  const db: FakePlayer[] = (opts.players ?? PLAYERS).map((p) => ({ ...p }));
  const calls: Call[] = [];
  /** The list requests (GET), for the search and filter checks. */
  const gets: URL[] = [];
  let failedOnce = false;
  let divisionCalls = 0;
  const m = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = new Headers(init?.headers);
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    if (method !== 'GET') calls.push({ method, url, body, requestId: headers.get('X-Request-ID') });
    else gets.push(url);
    if (url.pathname === '/api/public/tournament') {
      divisionCalls += 1;
      if (opts.divisionsStatus) return reply(opts.divisionsStatus, { code: 'INTERNAL_ERROR' });
      if (opts.divisionsFailAfterFirst && divisionCalls > 1) return reply(500, { code: 'INTERNAL_ERROR' });
      return reply(200, { name: 'Rally Open', date: '2026-12-29', venue: 'Bratislava', divisions: DIVISIONS });
    }
    // REG-004 AC2: the possible-duplicates section reads its own route; these tests have no pair to show.
    if (url.pathname === '/api/admin/players/duplicates' && method === 'GET') return reply(200, { pairs: [] });
    if (url.pathname === '/api/admin/players' && method === 'GET') {
      if (opts.playersHandler) return opts.playersHandler(url);
      const q = url.searchParams.get('q');
      const divisionId = url.searchParams.get('divisionId');
      const list = db.filter((p) => (!divisionId || p.divisionId === divisionId) && (!q || fold(p.name).includes(fold(q))));
      return reply(200, { players: list });
    }
    if (url.pathname === '/api/admin/players' && method === 'POST') {
      if (opts.gate) await opts.gate;
      if (opts.networkFailOnce && !failedOnce) {
        failedOnce = true;
        throw new TypeError('Failed to fetch');
      }
      if (opts.writeStatus) return reply(opts.writeStatus, opts.writeBody ?? { code: 'INTERNAL_ERROR' });
      const created: FakePlayer = {
        id: `p${db.length + 10}`,
        name: String(body?.name),
        age: Number(body?.age),
        sex: String(body?.sex),
        phone: (body?.phone as string | null) ?? null,
        email: (body?.email as string | null) ?? null,
        personalTokenHash: 'hash-not-real',
        status: opts.createdStatus ?? 'active',
        source: 'admin',
        divisionId: null,
        divisionManual: false,
        isDuplicate: Boolean(opts.duplicate),
        createdAt: '2026-12-17',
        updatedAt: '2026-12-17',
      };
      db.push(created);
      return reply(201, { player: created, personalToken: 'test-token-not-real' });
    }
    const patch = /^\/api\/admin\/players\/([^/]+)$/.exec(url.pathname);
    if (patch && method === 'PATCH') {
      if (opts.gate) await opts.gate;
      if (opts.networkFailOnce && !failedOnce) {
        failedOnce = true;
        throw new TypeError('Failed to fetch');
      }
      const refusal = opts.patchRefusals?.shift();
      if (refusal) return reply(refusal, { code: 'INTERNAL_ERROR' });
      if (opts.patchStatus) return reply(opts.patchStatus, opts.patchBody ?? { code: 'INTERNAL_ERROR' });
      const target = db.find((p) => p.id === patch[1]);
      if (!target) return reply(404, { code: 'NOT_FOUND' });
      if (body?.name !== undefined) target.name = String(body.name);
      if (body?.age !== undefined) target.age = Number(body.age);
      if (body?.sex !== undefined) target.sex = String(body.sex);
      if (body?.phone !== undefined) target.phone = body.phone as string | null;
      if (body?.email !== undefined) target.email = body.email as string | null;
      return reply(200, { player: target });
    }
    throw new Error(`unexpected ${method} ${url.pathname}`);
  });
  vi.stubGlobal('fetch', m);
  return { calls, gets, db };
}

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <PlayersScreen />
    </QueryClientProvider>,
  );
  return client;
}

// The rows of the players table. A waiting player also shows in the review list (REG-005 AC2), so a name is looked up in the table.
const tableOf = () => screen.getByRole('table');
/** The table when one is shown, else the page: a player a filter hides is gone from the table, not from the review. */
const inTable = (): HTMLElement => (document.querySelector('table.admin-data-table') as HTMLElement | null) ?? document.body;

async function rowOf(name: string) {
  await screen.findByRole('table');
  const cell = await within(tableOf()).findByText(name);
  return cell.closest('tr')!;
}

const searchBox = () => screen.getByRole('searchbox', { name: 'Hľadať hráča podľa mena' });
const formEl = () => document.querySelector('form.admin-form-grid') as HTMLFormElement;
const formSection = () => document.querySelector('section.admin-player-form') as HTMLElement;
const submitOf = () => within(formEl()).getByRole('button', { name: /Pridať hráča|Uložiť zmeny|Ukladá sa/ });
const openAddButton = () => screen.getByRole('button', { name: 'Pridať hráča' });

describe('ADM-003 AC1: the admin players list', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('ADM-003 AC1: each row shows name, age, sex, status, source and division in Slovak', async () => {
    fakeServer();
    renderScreen();
    const row = await rowOf('Mária Kováčová');
    const cells = within(row).getAllByRole('cell');
    expect(cells[2]).toHaveTextContent('Mária Kováčová');
    expect(cells[4]).toHaveTextContent('34');
    expect(cells[5]).toHaveTextContent('Žena');
    expect(cells[6]).toHaveTextContent('Aktívny');
    expect(cells[7]).toHaveTextContent('QR kód');
    expect(cells[8]).toHaveTextContent('Muži 18–35');
  });

  it('ADM-003 AC1, DIV-012 item 1: the "Fáza" column next to the division shows each player\'s phase (1 when the answer has none)', async () => {
    fakeServer();
    renderScreen();
    const heads = (await screen.findAllByRole('columnheader')).map((h) => h.textContent);
    expect(heads.indexOf('FÁZA')).toBe(heads.indexOf('KATEGÓRIA') + 1);
    expect(within(await rowOf('Mária Kováčová')).getAllByRole('cell')[9]).toHaveTextContent(/^1$/);
    expect(within(await rowOf('Ján Varga')).getAllByRole('cell')[9]).toHaveTextContent(/^2$/);
  });

  it('ADM-003 AC1: the column headings are the ones the spec names, and the last one is the actions column', async () => {
    fakeServer();
    renderScreen();
    await rowOf('Mária Kováčová');
    const headings = screen.getAllByRole('columnheader').map((h) => h.textContent);
    expect(headings).toEqual(['', 'PRÍTOMNOSŤ', 'HRÁČ', 'OVERENIE SSTZ', 'VEK', 'POHLAVIE', 'STAV', 'ZDROJ', 'KATEGÓRIA', 'FÁZA', 'REGISTROVANÝ', 'Akcie']);
  });

  it('ADM-003 AC1: missing age and sex show an empty value, never 0 or null', async () => {
    fakeServer();
    renderScreen();
    const row = await rowOf('Peter Novák');
    const cells = within(row).getAllByRole('cell');
    expect(cells[4]).not.toHaveTextContent(/^0$/);
    expect(cells[4]).not.toHaveTextContent(/null/i);
    expect(cells[5]).not.toHaveTextContent(/null/i);
    expect(within(cells[4]).getByText('—')).toBeInTheDocument();
    expect(within(cells[5]).getByText('—')).toBeInTheDocument();
  });

  it('ADM-003 AC1: a player without a division shows an empty value in the division column', async () => {
    fakeServer();
    renderScreen();
    const row = await rowOf('Peter Novák');
    expect(within(within(row).getAllByRole('cell')[8]).getByText('—')).toBeInTheDocument();
    expect(within(row).getByText('Pridal admin')).toBeInTheDocument();
    expect(within(row).getByText('Čaká na schválenie')).toBeInTheDocument();
  });

  it('ADM-003 AC1: phone, email and the token hash are never shown', async () => {
    fakeServer();
    renderScreen();
    await rowOf('Mária Kováčová');
    const text = document.body.textContent ?? '';
    expect(text).not.toContain('+421');
    expect(text).not.toContain('example.test');
    expect(text).not.toContain('hash-not-real');
    expect(screen.queryByText(/ID HRÁČA/)).toBeNull();
  });

  it('ADM-003 AC1: rows keep the order the server sends (the server sorts with Slovak collation)', async () => {
    fakeServer();
    renderScreen();
    await rowOf('Mária Kováčová');
    const names = screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[2].querySelector('strong')?.textContent);
    expect(names).toEqual(['Mária Kováčová', 'Peter Novák', 'Ján Varga']);
  });

  it('ADM-003 AC1 / ADM-003 AC4: the attendance tick (ADM-021), edit, "Odkaz a QR" and "Nový odkaz" (REG-007 AC13 and AC9), the Off / Klub / SSTZ toggle (ADM-022), withdraw (REG-007 AC1, #290) and delete (PRV-004, #397) are the row actions; merge, move and export are not built here (the import button is REG-007 AC2, #373)', async () => {
    fakeServer();
    renderScreen();
    const row = await rowOf('Mária Kováčová');
    const buttons = within(row).getAllByRole('button');
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Prítomný: Mária Kováčová', 'Upraviť hráča Mária Kováčová', 'Odkaz a QR hráča Mária Kováčová', 'Nový odkaz pre hráča Mária Kováčová', 'Off: Mária Kováčová', 'Klub: Mária Kováčová', 'SSTZ: Mária Kováčová', 'Odhlásiť hráča Mária Kováčová', 'Vymazať údaje hráča Mária Kováčová']);
    expect(screen.queryByRole('button', { name: /zlúčiť|presunúť|exportovať/i })).toBeNull();
  });

  it('ADM-003 AC1: a list with no players says so', async () => {
    fakeServer({ players: [] });
    renderScreen();
    expect(await screen.findByText('Zatiaľ tu nie sú žiadni hráči')).toBeInTheDocument();
  });

  it('ADM-003 AC1: while the list loads, a loading message is shown', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    fakeServer({ playersHandler: async () => (await gate, reply(200, { players: PLAYERS })) });
    renderScreen();
    expect(await screen.findByRole('status')).toHaveTextContent('Načítavajú sa hráči…');
    release();
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  });

  it('ADM-003 AC1: a failed answer shows the error, and the retry button asks again', async () => {
    let calls = 0;
    fakeServer({
      playersHandler: () => {
        calls += 1;
        return calls === 1 ? reply(500, { code: 'INTERNAL_ERROR' }) : reply(200, { players: PLAYERS });
      },
    });
    renderScreen();
    // The review has its own read and its own panel (REG-005 AC2): this test looks at the table's panel.
    const panel = (await screen.findByText(/Nastala neočakávaná chyba servera/)).closest('.admin-players-error') as HTMLElement;
    expect(panel).toHaveAttribute('role', 'alert');
    fireEvent.click(within(panel).getByRole('button', { name: 'Skúsiť znova' }));
    expect(await screen.findByText('Mária Kováčová')).toBeInTheDocument();
    expect(calls).toBe(2);
  });
});

describe('ADM-003 AC2: search and division filter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('ADM-003 AC2: a name typed without diacritics finds the player through the server search (I18N-006)', async () => {
    const { gets } = fakeServer();
    renderScreen();
    await rowOf('Mária Kováčová');
    fireEvent.change(searchBox(), { target: { value: 'kovac' } });
    expect(await screen.findByText('Mária Kováčová')).toBeInTheDocument();
    await waitFor(() => expect(within(inTable()).queryByText('Ján Varga')).toBeNull());
    expect(gets.some((u) => u.searchParams.get('q') === 'kovac')).toBe(true);
  });

  it('ADM-003 AC2: the search waits for a pause, so each keystroke does not send a request', async () => {
    const { gets } = fakeServer();
    renderScreen();
    await rowOf('Mária Kováčová');
    const input = searchBox();
    fireEvent.change(input, { target: { value: 'J' } });
    fireEvent.change(input, { target: { value: 'Já' } });
    fireEvent.change(input, { target: { value: 'Ján' } });
    await waitFor(() => expect(within(inTable()).queryByText('Mária Kováčová')).toBeNull());
    expect(gets.map((u) => u.searchParams.get('q')).filter((q) => q !== null)).toEqual(['Ján']);
  });

  it('ADM-003 AC2: the typed name never reaches the address bar', async () => {
    fakeServer();
    const before = window.location.href;
    renderScreen();
    await rowOf('Mária Kováčová');
    fireEvent.change(searchBox(), { target: { value: 'Mária' } });
    await waitFor(() => expect(searchBox()).toHaveValue('Mária'));
    expect(window.location.href).toBe(before);
    expect(window.location.search).not.toContain('M%C3%A1ria');
    expect(window.location.search).not.toContain('Mária');
  });

  it('ADM-003 AC2: a search with no hit says that no player matches, with the search icon', async () => {
    fakeServer();
    renderScreen();
    await rowOf('Mária Kováčová');
    fireEvent.change(searchBox(), { target: { value: 'Xyzzy' } });
    expect(await screen.findByText('Nenašli sa žiadni hráči')).toBeInTheDocument();
    expect(screen.getByText('Skús iné meno alebo kategóriu.')).toBeInTheDocument();
  });

  it('ADM-003 AC2: choosing a division sends its id and shows only its players', async () => {
    const { gets } = fakeServer();
    renderScreen();
    await rowOf('Mária Kováčová');
    fireEvent.change(screen.getByRole('combobox', { name: 'Filtrovať podľa kategórie' }), { target: { value: 'd2' } });
    expect(await within(tableOf()).findByText('Ján Varga')).toBeInTheDocument();
    await waitFor(() => expect(within(inTable()).queryByText('Mária Kováčová')).toBeNull());
    expect(gets.some((u) => u.searchParams.get('divisionId') === 'd2')).toBe(true);
  });

  it('ADM-003 AC2: the division choices are the tournament divisions, with "all" first', async () => {
    fakeServer();
    renderScreen();
    await rowOf('Mária Kováčová');
    const options = within(screen.getByRole('combobox', { name: 'Filtrovať podľa kategórie' })).getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['Všetky kategórie', 'Muži 18–35', 'Deti do 18']);
  });

  it('ADM-003 AC2: a filter with no match keeps the no-match state, not the empty one', async () => {
    fakeServer();
    renderScreen();
    await rowOf('Mária Kováčová');
    fireEvent.change(screen.getByRole('combobox', { name: 'Filtrovať podľa kategórie' }), { target: { value: 'd1' } });
    await waitFor(() => expect(within(inTable()).queryByText('Ján Varga')).toBeNull());
    fireEvent.change(searchBox(), { target: { value: 'Ján' } });
    expect(await screen.findByText('Nenašli sa žiadni hráči')).toBeInTheDocument();
  });

  it('ADM-003 AC2: the late answer for an older search does not replace the rows of the newer search', async () => {
    let releaseOld!: () => void;
    const gateOld = new Promise<void>((resolve) => (releaseOld = resolve));
    let oldAnswered = false;
    const asked: string[] = [];
    fakeServer({
      playersHandler: async (url) => {
        const q = url.searchParams.get('q') ?? '';
        asked.push(q);
        if (q === 'Mária') {
          await gateOld;
          oldAnswered = true;
        }
        return reply(200, { players: PLAYERS.filter((p) => !q || fold(p.name).includes(fold(q))) });
      },
    });
    renderScreen();
    await rowOf('Peter Novák');
    fireEvent.change(searchBox(), { target: { value: 'Mária' } });
    // The older search is now waiting for its answer.
    await waitFor(() => expect(asked).toContain('Mária'));
    fireEvent.change(searchBox(), { target: { value: 'Ján' } });
    // The newer search is answered and shown while the older one is still waiting.
    expect(await within(tableOf()).findByText('Ján Varga')).toBeInTheDocument();
    releaseOld();
    // Wait until the late answer has been handed over, and until the old row would have appeared.
    await waitFor(() => expect(oldAnswered).toBe(true));
    // A real 50 ms wait lets the late answer reach the screen before the check.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    await waitFor(() => expect(within(tableOf()).queryByText('Mária Kováčová')).toBeNull());
    expect(within(tableOf()).getByText('Ján Varga')).toBeInTheDocument();
  });
});

describe('ADM-003 AC1: division, sex and count details', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('ADM-003 AC1: a failed division lookup is not shown as no division; it is said and can be retried', async () => {
    fakeServer({ divisionsStatus: 500 });
    renderScreen();
    expect(await screen.findByText('Kategórie sa nepodarilo načítať.')).toBeInTheDocument();
    const row = await rowOf('Mária Kováčová');
    const cell = within(row).getAllByRole('cell')[8];
    expect(cell).toHaveTextContent('Nepodarilo sa načítať');
    expect(cell).not.toHaveTextContent('—');
    // A player with no division still shows the empty value.
    const noDivision = within(await rowOf('Peter Novák')).getAllByRole('cell')[8];
    expect(within(noDivision).getByText('—')).toBeInTheDocument();
  });

  it('ADM-003 AC1: a division id the loaded options do not know is shown as unknown, not as no division', async () => {
    fakeServer({ players: [{ ...PLAYERS[0], divisionId: 'd9' }] });
    renderScreen();
    const row = await rowOf('Mária Kováčová');
    const cell = within(row).getAllByRole('cell')[8];
    expect(cell).toHaveTextContent('Neznáma kategória');
    expect(cell).not.toHaveTextContent('—');
  });

  it('ADM-003 AC1: a player whose sex was not given shows the registration answer "Neuvedené", never "Iné"', async () => {
    fakeServer({ players: [{ ...PLAYERS[0], sex: 'other' }] });
    renderScreen();
    const row = await rowOf('Mária Kováčová');
    expect(within(row).getAllByRole('cell')[5]).toHaveTextContent('Neuvedené');
  });

  it('ADM-003 AC1: the count is shown after the answer, not while the list loads', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    fakeServer({ playersHandler: async () => (await gate, reply(200, { players: PLAYERS })) });
    renderScreen();
    expect(await screen.findByRole('status')).toBeInTheDocument();
    expect(screen.queryByText(/Zobrazen/)).toBeNull();
    release();
    expect(await screen.findByText('Zobrazení 3 hráči')).toBeInTheDocument();
  });
});

describe('REG-007 AC1: the admin adds and edits a player', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('REG-007 AC1: the form opens with the focus in it, and closing returns the focus to the button that opened it', async () => {
    fakeServer();
    renderScreen();
    await rowOf('Mária Kováčová');
    fireEvent.click(openAddButton());
    expect(document.activeElement).toBe(document.getElementById('player-form-name'));
    fireEvent.click(within(formSection()).getByRole('button', { name: 'Zrušiť' }));
    expect(document.querySelector('form.admin-form-grid')).toBeNull();
    expect(document.activeElement).toBe(openAddButton());
  });

  it('REG-007 AC1: Escape closes a clean form; a form with changes asks first', async () => {
    fakeServer();
    renderScreen();
    await rowOf('Mária Kováčová');
    fireEvent.click(openAddButton());
    fireEvent.change(document.getElementById('player-form-name') as HTMLInputElement, { target: { value: 'Lucia Szabová' } });
    fireEvent.keyDown(document.getElementById('player-form-name') as HTMLInputElement, { key: 'Escape' });
    expect(await screen.findByText('Máte neuložené zmeny. Naozaj chcete formulár zavrieť?')).toBeInTheDocument();
    expect(formEl()).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Pokračovať v úprave' }));
    expect(screen.queryByText('Máte neuložené zmeny. Naozaj chcete formulár zavrieť?')).toBeNull();
    fireEvent.keyDown(document.getElementById('player-form-name') as HTMLInputElement, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Zavrieť bez uloženia' }));
    expect(formEl()).toBeNull();
  });

  it('REG-007 AC1: a clean Escape closes the form at once', async () => {
    fakeServer();
    renderScreen();
    await rowOf('Mária Kováčová');
    fireEvent.click(openAddButton());
    fireEvent.keyDown(document.getElementById('player-form-name') as HTMLInputElement, { key: 'Escape' });
    expect(formEl()).toBeNull();
  });

  it('REG-007 AC1: a player under 16 needs the parent or guardian confirmation, and the field says so', async () => {
    const { calls } = fakeServer();
    renderScreen();
    await rowOf('Mária Kováčová');
    fireEvent.click(openAddButton());
    fireEvent.change(document.getElementById('player-form-name') as HTMLInputElement, { target: { value: 'Martin Tóth' } });
    fireEvent.change(document.getElementById('player-form-age') as HTMLInputElement, { target: { value: '15' } });
    fireEvent.change(document.getElementById('player-form-sex') as HTMLSelectElement, { target: { value: 'M' } });
    fireEvent.click(submitOf());
    expect(await screen.findByText('Pre hráčov do 16 rokov je potrebný súhlas zákonného zástupcu.')).toBeInTheDocument();
    expect(calls.length).toBe(0);
    fireEvent.click(screen.getByLabelText(/Mám súhlas zákonného zástupcu/));
    fireEvent.click(submitOf());
    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0].body).toMatchObject({ name: 'Martin Tóth', age: 15, sex: 'M', parentConsent: true });
  });

  it('REG-007 AC1: empty required fields are named at their fields and nothing is sent', async () => {
    const { calls } = fakeServer();
    renderScreen();
    await rowOf('Mária Kováčová');
    fireEvent.click(openAddButton());
    fireEvent.click(submitOf());
    expect(await screen.findByText('Zadajte meno a priezvisko (1 až 80 znakov).')).toBeInTheDocument();
    expect(screen.getByText('Zadajte vek od 4 do 100 rokov.')).toBeInTheDocument();
    expect(screen.getByText('Vyberte možnosť.')).toBeInTheDocument();
    expect(calls.length).toBe(0);
  });

  it('REG-007 AC1: adding a player saves it, shows it in the list and says so; focus goes back to the button', async () => {
    const { calls, db } = fakeServer();
    renderScreen();
    await rowOf('Mária Kováčová');
    fireEvent.click(openAddButton());
    fireEvent.change(document.getElementById('player-form-name') as HTMLInputElement, { target: { value: 'Lucia Szabová' } });
    fireEvent.change(document.getElementById('player-form-age') as HTMLInputElement, { target: { value: '29' } });
    fireEvent.change(document.getElementById('player-form-sex') as HTMLSelectElement, { target: { value: 'F' } });
    fireEvent.click(submitOf());
    expect(await screen.findByText('Hráč bol pridaný.')).toBeInTheDocument();
    expect(calls[0].body).toEqual({ name: 'Lucia Szabová', age: 29, sex: 'F', phone: null, email: null });
    expect(db.some((p) => p.name === 'Lucia Szabová')).toBe(true);
    expect(await screen.findByText('Lucia Szabová')).toBeInTheDocument();
    expect(formEl()).toBeNull();
    // REG-007 AC8 (#1632): the player's link has the focus first; closing it gives the focus back.
    fireEvent.click(screen.getByRole('button', { name: 'Hotovo' }));
    expect(document.activeElement).toBe(openAddButton());
  });

  it('REG-004 AC1: a player saved with a possible duplicate is saved and the admin is told', async () => {
    fakeServer({ duplicate: true });
    renderScreen();
    await rowOf('Mária Kováčová');
    fireEvent.click(openAddButton());
    fireEvent.change(document.getElementById('player-form-name') as HTMLInputElement, { target: { value: 'Mária Kováčová' } });
    fireEvent.change(document.getElementById('player-form-age') as HTMLInputElement, { target: { value: '34' } });
    fireEvent.change(document.getElementById('player-form-sex') as HTMLSelectElement, { target: { value: 'F' } });
    fireEvent.click(submitOf());
    expect(await screen.findByText(/Pozor: hráč s rovnakým menom, vekom a pohlavím už v zozname je/)).toBeInTheDocument();
  });

  it('REG-007 AC1: a refusal names its field in Slovak, not the server code', async () => {
    fakeServer({ writeStatus: 400, writeBody: { code: 'VALIDATION_ERROR', field: 'phone' } });
    renderScreen();
    await rowOf('Mária Kováčová');
    fireEvent.click(openAddButton());
    fireEvent.change(document.getElementById('player-form-name') as HTMLInputElement, { target: { value: 'Lucia Szabová' } });
    fireEvent.change(document.getElementById('player-form-age') as HTMLInputElement, { target: { value: '29' } });
    fireEvent.change(document.getElementById('player-form-sex') as HTMLSelectElement, { target: { value: 'F' } });
    fireEvent.change(document.getElementById('player-form-phone') as HTMLInputElement, { target: { value: '+421 900 000 002' } });
    fireEvent.click(submitOf());
    expect(await screen.findByText('Zadajte telefón so 6 až 20 znakmi (číslice, medzery, +, - a zátvorky).')).toBeInTheDocument();
    expect(screen.queryByText('VALIDATION_ERROR')).toBeNull();
    expect(formEl()).not.toBeNull();
  });

  it('REG-007 AC1: a double tap saves once', async () => {
    const { calls } = fakeServer();
    renderScreen();
    await rowOf('Mária Kováčová');
    fireEvent.click(openAddButton());
    fireEvent.change(document.getElementById('player-form-name') as HTMLInputElement, { target: { value: 'Lucia Szabová' } });
    fireEvent.change(document.getElementById('player-form-age') as HTMLInputElement, { target: { value: '29' } });
    fireEvent.change(document.getElementById('player-form-sex') as HTMLSelectElement, { target: { value: 'F' } });
    const submit = submitOf();
    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(await screen.findByText('Hráč bol pridaný.')).toBeInTheDocument();
    expect(calls.filter((c) => c.method === 'POST').length).toBe(1);
  });

  it('REG-007 AC1: a retry after a lost answer keeps the request id, so the server saves once', async () => {
    const { calls } = fakeServer({ networkFailOnce: true });
    renderScreen();
    await rowOf('Mária Kováčová');
    fireEvent.click(openAddButton());
    fireEvent.change(document.getElementById('player-form-name') as HTMLInputElement, { target: { value: 'Lucia Szabová' } });
    fireEvent.change(document.getElementById('player-form-age') as HTMLInputElement, { target: { value: '29' } });
    fireEvent.change(document.getElementById('player-form-sex') as HTMLSelectElement, { target: { value: 'F' } });
    fireEvent.click(submitOf());
    expect(await screen.findByText('Nie je spojenie so serverom. Skontrolujte pripojenie a skúste to znova.')).toBeInTheDocument();
    fireEvent.click(submitOf());
    expect(await screen.findByText('Hráč bol pridaný.')).toBeInTheDocument();
    const posts = calls.filter((c) => c.method === 'POST');
    expect(posts.length).toBe(2);
    expect(posts[0].requestId).toBeTruthy();
    expect(posts[1].requestId).toBe(posts[0].requestId);
  });

  it('REG-007 AC1: the edit form opens with the player, sends only the changed fields, and refreshes the list', async () => {
    const { calls, db } = fakeServer();
    renderScreen();
    const row = await rowOf('Mária Kováčová');
    const edit = within(row).getByRole('button', { name: 'Upraviť hráča Mária Kováčová' });
    fireEvent.click(edit);
    expect((document.getElementById('player-form-name') as HTMLInputElement).value).toBe('Mária Kováčová');
    expect((document.getElementById('player-form-age') as HTMLInputElement).value).toBe('34');
    expect((document.getElementById('player-form-sex') as HTMLSelectElement).value).toBe('F');
    expect((document.getElementById('player-form-phone') as HTMLInputElement).value).toBe('+421 900 000 001');
    expect(document.activeElement).toBe(document.getElementById('player-form-name'));
    fireEvent.change(document.getElementById('player-form-name') as HTMLInputElement, { target: { value: 'Mária Balážová' } });
    fireEvent.click(submitOf());
    expect(await screen.findByText('Zmeny boli uložené.')).toBeInTheDocument();
    expect(calls[0].method).toBe('PATCH');
    expect(calls[0].body).toEqual({ name: 'Mária Balážová' });
    expect(calls[0].requestId).toBeTruthy();
    expect(db[0].name).toBe('Mária Balážová');
    expect(await screen.findByText('Mária Balážová')).toBeInTheDocument();
    expect(document.activeElement).toBe(edit);
  });

  it('REG-007 AC1: an edit that changes nothing sends nothing and closes', async () => {
    const { calls } = fakeServer();
    renderScreen();
    const row = await rowOf('Mária Kováčová');
    fireEvent.click(within(row).getByRole('button', { name: 'Upraviť hráča Mária Kováčová' }));
    fireEvent.click(submitOf());
    await waitFor(() => expect(formEl()).toBeNull());
    expect(calls.length).toBe(0);
  });

  it('REG-007 AC1: a player whose age was given cannot have it cleared; the form says so and sends nothing', async () => {
    const { calls } = fakeServer();
    renderScreen();
    const row = await rowOf('Mária Kováčová');
    fireEvent.click(within(row).getByRole('button', { name: 'Upraviť hráča Mária Kováčová' }));
    fireEvent.change(document.getElementById('player-form-age') as HTMLInputElement, { target: { value: '' } });
    fireEvent.click(submitOf());
    expect(await screen.findByText('Vek sa nedá vymazať. Zadajte vek od 4 do 100 rokov.')).toBeInTheDocument();
    expect(calls.length).toBe(0);
  });

  it('REG-007 AC1: an edit does not change the division and the form says so', async () => {
    fakeServer();
    renderScreen();
    const row = await rowOf('Mária Kováčová');
    fireEvent.click(within(row).getByRole('button', { name: 'Upraviť hráča Mária Kováčová' }));
    expect(screen.getByText('Úprava nemení kategóriu hráča.')).toBeInTheDocument();
    expect(document.getElementById('player-form-division')).toBeNull();
  });

  it('REG-007 AC1: age and sex never reach a URL or a list request', async () => {
    const { calls } = fakeServer();
    const before = window.location.href;
    renderScreen();
    const row = await rowOf('Mária Kováčová');
    fireEvent.click(within(row).getByRole('button', { name: 'Upraviť hráča Mária Kováčová' }));
    fireEvent.change(document.getElementById('player-form-age') as HTMLInputElement, { target: { value: '35' } });
    fireEvent.click(submitOf());
    await screen.findByText('Zmeny boli uložené.');
    expect(window.location.href).toBe(before);
    expect(calls.every((c) => !c.url.searchParams.has('age') && !c.url.searchParams.has('sex'))).toBe(true);
    // The save changes the age in the body only.
    expect(calls[0].body).toEqual({ age: 35 });
  });
});

describe('REG-007 AC1: review fixes of the add and edit form', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('REG-007 AC1: row edit buttons are disabled while a form is open, so typed data cannot be lost', async () => {
    fakeServer();
    renderScreen();
    const row = await rowOf('Mária Kováčová');
    const edit = within(row).getByRole('button', { name: 'Upraviť hráča Mária Kováčová' });
    expect(edit).toBeEnabled();
    fireEvent.click(openAddButton());
    expect(within(row).getByRole('button', { name: 'Upraviť hráča Mária Kováčová' })).toBeDisabled();
  });

  it('REG-007 AC1: while a save is on its way the form cannot be closed or changed; Escape and the buttons do nothing', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    fakeServer({ gate });
    renderScreen();
    await rowOf('Mária Kováčová');
    fireEvent.click(openAddButton());
    fireEvent.change(document.getElementById('player-form-name') as HTMLInputElement, { target: { value: 'Lucia Szabová' } });
    fireEvent.change(document.getElementById('player-form-age') as HTMLInputElement, { target: { value: '29' } });
    fireEvent.change(document.getElementById('player-form-sex') as HTMLSelectElement, { target: { value: 'F' } });
    fireEvent.click(submitOf());
    await waitFor(() => expect(submitOf()).toBeDisabled());
    expect(document.getElementById('player-form-name')).toBeDisabled();
    expect(document.getElementById('player-form-age')).toBeDisabled();
    fireEvent.keyDown(document.getElementById('player-form-name') as HTMLInputElement, { key: 'Escape' });
    expect(formEl()).not.toBeNull();
    expect(within(formSection()).getByRole('button', { name: 'Zrušiť' })).toBeDisabled();
    expect(within(formSection()).getByRole('button', { name: 'Zavrieť formulár' })).toBeDisabled();
    release();
    expect(await screen.findByText('Hráč bol pridaný.')).toBeInTheDocument();
    expect(formEl()).toBeNull();
  });

  it('REG-007 AC1: an edit sends sex, phone and email when they changed, and a cleared phone is sent as null', async () => {
    const { calls, db } = fakeServer();
    renderScreen();
    const row = await rowOf('Mária Kováčová');
    fireEvent.click(within(row).getByRole('button', { name: 'Upraviť hráča Mária Kováčová' }));
    fireEvent.change(document.getElementById('player-form-sex') as HTMLSelectElement, { target: { value: 'M' } });
    fireEvent.change(document.getElementById('player-form-phone') as HTMLInputElement, { target: { value: '' } });
    fireEvent.change(document.getElementById('player-form-email') as HTMLInputElement, { target: { value: 'maria.nova@example.test' } });
    fireEvent.click(submitOf());
    expect(await screen.findByText('Zmeny boli uložené.')).toBeInTheDocument();
    expect(calls[0].body).toEqual({ sex: 'M', phone: null, email: 'maria.nova@example.test' });
    expect(db[0].phone).toBeNull();
    expect(db[0].email).toBe('maria.nova@example.test');
  });

  it('REG-007 AC1: an edit does not send phone or email that were not changed, even when the saved value would not pass today', async () => {
    const { calls } = fakeServer({
      players: [{ ...PLAYERS[0], phone: '+421 900 00', email: 'old-address' }],
    });
    renderScreen();
    const row = await rowOf('Mária Kováčová');
    fireEvent.click(within(row).getByRole('button', { name: 'Upraviť hráča Mária Kováčová' }));
    fireEvent.change(document.getElementById('player-form-name') as HTMLInputElement, { target: { value: 'Mária Balážová' } });
    fireEvent.click(submitOf());
    expect(await screen.findByText('Zmeny boli uložené.')).toBeInTheDocument();
    expect(calls[0].body).toEqual({ name: 'Mária Balážová' });
  });

  it('REG-007 AC1: a failed edit shows the server text and keeps the typed values', async () => {
    fakeServer({ patchStatus: 500, patchBody: { code: 'INTERNAL_ERROR' } });
    renderScreen();
    const row = await rowOf('Mária Kováčová');
    fireEvent.click(within(row).getByRole('button', { name: 'Upraviť hráča Mária Kováčová' }));
    fireEvent.change(document.getElementById('player-form-name') as HTMLInputElement, { target: { value: 'Mária Balážová' } });
    fireEvent.click(submitOf());
    expect(await screen.findByText('Nastala neočakávaná chyba servera. Skúste to neskôr znova.')).toBeInTheDocument();
    expect((document.getElementById('player-form-name') as HTMLInputElement).value).toBe('Mária Balážová');
    expect(formEl()).not.toBeNull();
  });

  it('REG-007 AC1: a full tournament says it is full, with the code text, and keeps the form', async () => {
    fakeServer({ writeStatus: 409, writeBody: { code: 'REGISTRATION_FULL' } });
    renderScreen();
    await rowOf('Mária Kováčová');
    fireEvent.click(openAddButton());
    fireEvent.change(document.getElementById('player-form-name') as HTMLInputElement, { target: { value: 'Lucia Szabová' } });
    fireEvent.change(document.getElementById('player-form-age') as HTMLInputElement, { target: { value: '29' } });
    fireEvent.change(document.getElementById('player-form-sex') as HTMLSelectElement, { target: { value: 'F' } });
    fireEvent.click(submitOf());
    expect(await screen.findByText('Kapacita registrácie na turnaj je naplnená.')).toBeInTheDocument();
    expect(formEl()).not.toBeNull();
  });

  it('REG-007 AC1: a player the server put on the waitlist gets a notice that says so', async () => {
    fakeServer({ createdStatus: 'waitlist' });
    renderScreen();
    await rowOf('Mária Kováčová');
    fireEvent.click(openAddButton());
    fireEvent.change(document.getElementById('player-form-name') as HTMLInputElement, { target: { value: 'Lucia Szabová' } });
    fireEvent.change(document.getElementById('player-form-age') as HTMLInputElement, { target: { value: '29' } });
    fireEvent.change(document.getElementById('player-form-sex') as HTMLSelectElement, { target: { value: 'F' } });
    fireEvent.click(submitOf());
    expect(await screen.findByText('Hráč bol pridaný na čakaciu listinu, lebo turnaj je plný.')).toBeInTheDocument();
    expect(screen.queryByText('Hráč bol pridaný.')).toBeNull();
  });

  it('REG-007 AC1: a server refusal that names a field puts the focus in that field', async () => {
    fakeServer({ writeStatus: 400, writeBody: { code: 'VALIDATION_ERROR', field: 'phone' } });
    renderScreen();
    await rowOf('Mária Kováčová');
    fireEvent.click(openAddButton());
    fireEvent.change(document.getElementById('player-form-name') as HTMLInputElement, { target: { value: 'Lucia Szabová' } });
    fireEvent.change(document.getElementById('player-form-age') as HTMLInputElement, { target: { value: '29' } });
    fireEvent.change(document.getElementById('player-form-sex') as HTMLSelectElement, { target: { value: 'F' } });
    fireEvent.change(document.getElementById('player-form-phone') as HTMLInputElement, { target: { value: '+421 900 000 002' } });
    fireEvent.click(submitOf());
    await waitFor(() => expect(document.activeElement).toBe(document.getElementById('player-form-phone')));
  });

  it('REG-007 AC1: "Pokračovať v úprave" puts the focus back in a field', async () => {
    fakeServer();
    renderScreen();
    await rowOf('Mária Kováčová');
    fireEvent.click(openAddButton());
    fireEvent.change(document.getElementById('player-form-name') as HTMLInputElement, { target: { value: 'Lucia Szabová' } });
    fireEvent.keyDown(document.getElementById('player-form-name') as HTMLInputElement, { key: 'Escape' });
    fireEvent.click(await screen.findByRole('button', { name: 'Pokračovať v úprave' }));
    expect(document.activeElement).toBe(document.getElementById('player-form-name'));
  });

  it('REG-007 AC1: a lost answer reloads the list, so a save that did go through shows at once', async () => {
    const { gets } = fakeServer({ networkFailOnce: true });
    renderScreen();
    await rowOf('Mária Kováčová');
    const before = gets.length;
    fireEvent.click(openAddButton());
    fireEvent.change(document.getElementById('player-form-name') as HTMLInputElement, { target: { value: 'Lucia Szabová' } });
    fireEvent.change(document.getElementById('player-form-age') as HTMLInputElement, { target: { value: '29' } });
    fireEvent.change(document.getElementById('player-form-sex') as HTMLSelectElement, { target: { value: 'F' } });
    fireEvent.click(submitOf());
    expect(await screen.findByText('Nie je spojenie so serverom. Skontrolujte pripojenie a skúste to znova.')).toBeInTheDocument();
    await waitFor(() => expect(gets.length).toBeGreaterThan(before));
  });

  it('REG-007 AC1: after a lost edit the retry sends the fields that were tried, even if they are back at the start', async () => {
    const { calls } = fakeServer({ networkFailOnce: true });
    renderScreen();
    const row = await rowOf('Mária Kováčová');
    fireEvent.click(within(row).getByRole('button', { name: 'Upraviť hráča Mária Kováčová' }));
    fireEvent.change(document.getElementById('player-form-name') as HTMLInputElement, { target: { value: 'Mária Balážová' } });
    fireEvent.change(document.getElementById('player-form-phone') as HTMLInputElement, { target: { value: '' } });
    fireEvent.click(submitOf());
    expect(await screen.findByText('Nie je spojenie so serverom. Skontrolujte pripojenie a skúste to znova.')).toBeInTheDocument();
    fireEvent.change(document.getElementById('player-form-name') as HTMLInputElement, { target: { value: 'Mária Kováčová' } });
    fireEvent.click(submitOf());
    expect(await screen.findByText('Zmeny boli uložené.')).toBeInTheDocument();
    expect(calls.length).toBe(2);
    expect(calls[1].body).toEqual({ name: 'Mária Kováčová', phone: null });
    // The body differs from the first try (the name is the start again), so it is a new request.
    expect(calls[1].requestId).not.toBe(calls[0].requestId);
  });

  it('ADM-003 AC1: a failed division refresh keeps the names already loaded and says the refresh failed', async () => {
    fakeServer({ divisionsFailAfterFirst: true });
    const queryClient = renderScreen();
    const row = await rowOf('Mária Kováčová');
    expect(within(row).getByText('Muži 18–35')).toBeInTheDocument();
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: divisionOptionsKey() });
    });
    expect(within(row).getByText('Muži 18–35')).toBeInTheDocument();
    expect(await screen.findByText('Kategórie sa nepodarilo načítať.')).toBeInTheDocument();
  });
});

describe('REG-007 AC1: second review fixes of the add and edit form', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  const fillNewPlayer = (age: string) => {
    fireEvent.change(document.getElementById('player-form-name') as HTMLInputElement, { target: { value: 'Lucia Szabová' } });
    fireEvent.change(document.getElementById('player-form-age') as HTMLInputElement, { target: { value: age } });
    fireEvent.change(document.getElementById('player-form-sex') as HTMLSelectElement, { target: { value: 'F' } });
  };
  const CONFLICT = 'Hráč už mohol byť uložený. Skontrolujte zoznam.';
  const NETWORK = 'Nie je spojenie so serverom. Skontrolujte pripojenie a skúste to znova.';

  it('REG-007 AC1: the discard question is hidden and its buttons are off while a save is on its way', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    fakeServer({ gate });
    renderScreen();
    await rowOf('Mária Kováčová');
    fireEvent.click(openAddButton());
    fillNewPlayer('29');
    fireEvent.click(within(formSection()).getByRole('button', { name: 'Zrušiť' }));
    expect(await screen.findByText('Máte neuložené zmeny. Naozaj chcete formulár zavrieť?')).toBeInTheDocument();
    fireEvent.click(submitOf());
    await waitFor(() => expect(submitOf()).toBeDisabled());
    expect(screen.queryByText('Máte neuložené zmeny. Naozaj chcete formulár zavrieť?')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Zavrieť bez uloženia' })).toBeNull();
    fireEvent.keyDown(document.getElementById('player-form-name') as HTMLInputElement, { key: 'Escape' });
    expect(formEl()).not.toBeNull();
    release();
    expect(await screen.findByText('Hráč bol pridaný.')).toBeInTheDocument();
    expect(formEl()).toBeNull();
  });

  it('REG-007 AC1: a changed retry of an add whose answer was lost asks first; nothing is sent until the admin chooses', async () => {
    const { calls, db } = fakeServer({ networkFailOnce: true });
    renderScreen();
    await rowOf('Mária Kováčová');
    fireEvent.click(openAddButton());
    fillNewPlayer('29');
    fireEvent.click(submitOf());
    expect(await screen.findByText(NETWORK)).toBeInTheDocument();
    fireEvent.change(document.getElementById('player-form-age') as HTMLInputElement, { target: { value: '30' } });
    fireEvent.click(submitOf());
    expect(await screen.findByText(CONFLICT)).toBeInTheDocument();
    expect(calls.filter((c) => c.method === 'POST').length).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Späť do formulára' }));
    expect(screen.queryByText(CONFLICT)).toBeNull();
    expect(formEl()).not.toBeNull();
    expect((document.getElementById('player-form-age') as HTMLInputElement).value).toBe('30');
    fireEvent.click(submitOf());
    expect(await screen.findByText(CONFLICT)).toBeInTheDocument();
    expect(calls.filter((c) => c.method === 'POST').length).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Uložiť aj tak' }));
    expect(await screen.findByText('Hráč bol pridaný.')).toBeInTheDocument();
    const posts = calls.filter((c) => c.method === 'POST');
    expect(posts.length).toBe(2);
    expect(posts[1].body).toMatchObject({ age: 30 });
    expect(posts[1].requestId).not.toBe(posts[0].requestId);
    expect(db.filter((p) => p.name === 'Lucia Szabová').length).toBe(1);
  });

  it('REG-007 AC1: a 503 is no answer like a lost connection: the network text shows, and a changed retry asks first', async () => {
    const { calls } = fakeServer({ writeStatus: 503, writeBody: { code: 'INTERNAL_ERROR' } });
    renderScreen();
    await rowOf('Mária Kováčová');
    fireEvent.click(openAddButton());
    fillNewPlayer('29');
    fireEvent.click(submitOf());
    expect(await screen.findByText(NETWORK)).toBeInTheDocument();
    fireEvent.change(document.getElementById('player-form-age') as HTMLInputElement, { target: { value: '30' } });
    fireEvent.click(submitOf());
    expect(await screen.findByText(CONFLICT)).toBeInTheDocument();
    expect(calls.filter((c) => c.method === 'POST').length).toBe(1);
  });

  it('REG-007 AC1: tried fields are cleared only after a success, not after a refusal', async () => {
    const { calls, db } = fakeServer({ networkFailOnce: true, patchRefusals: [500] });
    renderScreen();
    const row = await rowOf('Mária Kováčová');
    fireEvent.click(within(row).getByRole('button', { name: 'Upraviť hráča Mária Kováčová' }));
    fireEvent.change(document.getElementById('player-form-name') as HTMLInputElement, { target: { value: 'Mária Balážová' } });
    fireEvent.change(document.getElementById('player-form-phone') as HTMLInputElement, { target: { value: '' } });
    fireEvent.click(submitOf());
    expect(await screen.findByText(NETWORK)).toBeInTheDocument();
    fireEvent.change(document.getElementById('player-form-name') as HTMLInputElement, { target: { value: 'Mária Kováčová' } });
    fireEvent.click(submitOf());
    expect(await screen.findByText('Nastala neočakávaná chyba servera. Skúste to neskôr znova.')).toBeInTheDocument();
    fireEvent.change(document.getElementById('player-form-phone') as HTMLInputElement, { target: { value: '+421 900 000 001' } });
    fireEvent.click(submitOf());
    expect(await screen.findByText('Zmeny boli uložené.')).toBeInTheDocument();
    expect(calls.length).toBe(3);
    // The name and the phone were tried in the lost answer and in the refused one: the third save sends both.
    expect(calls[2].body).toEqual({ name: 'Mária Kováčová', phone: '+421 900 000 001' });
    expect(db[0].name).toBe('Mária Kováčová');
  });
});

describe('REG-007 AC1: an open question about a lost add closes when the form changes', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('REG-007 AC1: a changed field closes the question, Escape closes it too, and the next save asks again with the new values', async () => {
    const { calls } = fakeServer({ networkFailOnce: true });
    renderScreen();
    await rowOf('Mária Kováčová');
    fireEvent.click(openAddButton());
    fireEvent.change(document.getElementById('player-form-name') as HTMLInputElement, { target: { value: 'Lucia Szabová' } });
    fireEvent.change(document.getElementById('player-form-age') as HTMLInputElement, { target: { value: '29' } });
    fireEvent.change(document.getElementById('player-form-sex') as HTMLSelectElement, { target: { value: 'F' } });
    fireEvent.click(submitOf());
    expect(await screen.findByText('Nie je spojenie so serverom. Skontrolujte pripojenie a skúste to znova.')).toBeInTheDocument();
    fireEvent.change(document.getElementById('player-form-age') as HTMLInputElement, { target: { value: '30' } });
    fireEvent.click(submitOf());
    expect(await screen.findByText('Hráč už mohol byť uložený. Skontrolujte zoznam.')).toBeInTheDocument();
    // A change to any field closes the question, so the next save cannot send the old values.
    fireEvent.change(document.getElementById('player-form-name') as HTMLInputElement, { target: { value: 'Lucia Nová' } });
    expect(screen.queryByText('Hráč už mohol byť uložený. Skontrolujte zoznam.')).toBeNull();
    fireEvent.click(submitOf());
    expect(await screen.findByText('Hráč už mohol byť uložený. Skontrolujte zoznam.')).toBeInTheDocument();
    // Escape while the question is open goes back to the form.
    fireEvent.keyDown(document.getElementById('player-form-name') as HTMLInputElement, { key: 'Escape' });
    expect(screen.queryByText('Hráč už mohol byť uložený. Skontrolujte zoznam.')).toBeNull();
    expect(formEl()).not.toBeNull();
    expect(calls.filter((c) => c.method === 'POST').length).toBe(1);
    fireEvent.click(submitOf());
    fireEvent.click(await screen.findByRole('button', { name: 'Uložiť aj tak' }));
    expect(await screen.findByText('Hráč bol pridaný.')).toBeInTheDocument();
    const posts = calls.filter((c) => c.method === 'POST');
    expect(posts.length).toBe(2);
    expect(posts[1].body).toMatchObject({ name: 'Lucia Nová', age: 30 });
  });
});
