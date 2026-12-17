// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { PlayersScreen } from '../PlayersScreen';

// Synthetic players (Slovak sample names, docs/05-slovak.md). The answer carries contact fields and a token hash
// on purpose: the list must not show them (ADM-003 AC1).
const PLAYERS = [
  { id: 'p1', name: 'Mária Kováčová', age: 34, sex: 'F', phone: '+421 900 000 001', email: 'maria@example.test', personalTokenHash: 'hash-not-real', status: 'active', source: 'qr', divisionId: 'd1', divisionManual: false, isDuplicate: false, createdAt: '2026-12-01', updatedAt: '2026-12-01' },
  { id: 'p2', name: 'Peter Novák', age: null, sex: null, phone: null, email: null, personalTokenHash: 'hash-not-real', status: 'pending', source: 'admin', divisionId: null, divisionManual: false, isDuplicate: false, createdAt: '2026-12-01', updatedAt: '2026-12-01' },
  { id: 'p3', name: 'Ján Varga', age: 12, sex: 'M', phone: null, email: null, personalTokenHash: 'hash-not-real', status: 'waitlist', source: 'qr', divisionId: 'd2', divisionManual: true, isDuplicate: false, createdAt: '2026-12-01', updatedAt: '2026-12-01' },
];
const DIVISIONS = [
  { id: 'd1', name: 'Muži 18–35', stage: 'groups' },
  { id: 'd2', name: 'Deti do 18', stage: 'groups' },
];

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Lower case without diacritics, as the server's unaccent search compares names (I18N-006). */
const fold = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

type Handler = (url: URL) => Response | Promise<Response>;

/** Fake server: the admin players list (filtered by `q` and `divisionId` as the server does) and the public tournament. */
function fakeServer(opts: { players?: typeof PLAYERS; playersHandler?: Handler } = {}) {
  const requests: URL[] = [];
  const m = vi.fn(async (input: string | URL | Request) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, 'http://localhost');
    requests.push(url);
    if (url.pathname === '/api/public/tournament') return reply(200, { name: 'Rally Open', date: '2026-12-29', venue: 'Bratislava', divisions: DIVISIONS });
    if (url.pathname === '/api/admin/players') {
      if (opts.playersHandler) return opts.playersHandler(url);
      const q = url.searchParams.get('q');
      const divisionId = url.searchParams.get('divisionId');
      const list = (opts.players ?? PLAYERS).filter((p) => (!divisionId || p.divisionId === divisionId) && (!q || fold(p.name).includes(fold(q))));
      return reply(200, { players: list });
    }
    throw new Error(`unexpected ${url.pathname}`);
  });
  vi.stubGlobal('fetch', m);
  return { requests };
}

function renderScreen() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PlayersScreen />
    </QueryClientProvider>,
  );
}

async function rowOf(name: string) {
  const cell = await screen.findByText(name);
  return cell.closest('tr')!;
}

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
    expect(cells[0]).toHaveTextContent('Mária Kováčová');
    expect(cells[1]).toHaveTextContent('34');
    expect(cells[2]).toHaveTextContent('Žena');
    expect(cells[3]).toHaveTextContent('Aktívny');
    expect(cells[4]).toHaveTextContent('QR kód');
    expect(cells[5]).toHaveTextContent('Muži 18–35');
  });

  it('ADM-003 AC1: the column headings are the ones the spec names', async () => {
    fakeServer();
    renderScreen();
    await rowOf('Mária Kováčová');
    const headings = screen.getAllByRole('columnheader').map((h) => h.textContent);
    expect(headings).toEqual(['HRÁČ', 'VEK', 'POHLAVIE', 'STAV', 'ZDROJ', 'KATEGÓRIA']);
  });

  it('ADM-003 AC1: missing age and sex show an empty value, never 0 or null', async () => {
    fakeServer();
    renderScreen();
    const row = await rowOf('Peter Novák');
    const cells = within(row).getAllByRole('cell');
    expect(cells[1]).not.toHaveTextContent(/^0$/);
    expect(cells[1]).not.toHaveTextContent(/null/i);
    expect(cells[2]).not.toHaveTextContent(/null/i);
    expect(within(cells[1]).getByText('—')).toBeInTheDocument();
    expect(within(cells[2]).getByText('—')).toBeInTheDocument();
  });

  it('ADM-003 AC1: a player without a division shows an empty value in the division column', async () => {
    fakeServer();
    renderScreen();
    const row = await rowOf('Peter Novák');
    expect(within(within(row).getAllByRole('cell')[5]).getByText('—')).toBeInTheDocument();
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
    const names = screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[0].querySelector('strong')?.textContent);
    expect(names).toEqual(['Mária Kováčová', 'Peter Novák', 'Ján Varga']);
  });

  it('ADM-003 AC1: the rows carry no action buttons yet (later issues add them)', async () => {
    fakeServer();
    renderScreen();
    await rowOf('Mária Kováčová');
    expect(screen.queryByRole('button', { name: /upraviť|odhlásiť|zlúčiť|presunúť|vymazať/i })).toBeNull();
  });

  it('ADM-003 AC1: a list with no players says so', async () => {
    fakeServer({ players: [] });
    renderScreen();
    expect(await screen.findByText('Zatiaľ tu nie sú žiadni hráči')).toBeInTheDocument();
  });

  it('ADM-003 AC1: while the list loads, a loading message is shown', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    fakeServer({ playersHandler: async () => (await gate, reply(200, { players: [] })) });
    renderScreen();
    expect(await screen.findByRole('status')).toHaveTextContent('Načítavajú sa hráči…');
    release();
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  });

  it('ADM-003 AC1: a failed answer shows the error and can be retried', async () => {
    let calls = 0;
    fakeServer({
      playersHandler: () => {
        calls += 1;
        return calls === 1 ? reply(500, { code: 'INTERNAL_ERROR' }) : reply(200, { players: [] });
      },
    });
    renderScreen();
    expect(await screen.findByRole('alert')).toHaveTextContent('Nastala neočakávaná chyba servera');
    fireEvent.click(screen.getByRole('button', { name: 'Skúsiť znova' }));
    expect(await screen.findByText('Zatiaľ tu nie sú žiadni hráči')).toBeInTheDocument();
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
    const { requests } = fakeServer();
    renderScreen();
    await rowOf('Mária Kováčová');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Hľadať hráča podľa mena' }), { target: { value: 'kovac' } });
    await waitFor(() => expect(requests.some((u) => u.searchParams.get('q') === 'kovac')).toBe(true));
    expect(await screen.findByText('Mária Kováčová')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Peter Novák')).toBeNull());
  });

  it('ADM-003 AC2: the search waits for a pause, so each keystroke does not send a request', async () => {
    const { requests } = fakeServer();
    renderScreen();
    await rowOf('Mária Kováčová');
    const input = screen.getByRole('searchbox', { name: 'Hľadať hráča podľa mena' });
    fireEvent.change(input, { target: { value: 'J' } });
    fireEvent.change(input, { target: { value: 'Já' } });
    fireEvent.change(input, { target: { value: 'Ján' } });
    await waitFor(() => expect(requests.some((u) => u.searchParams.get('q') === 'Ján')).toBe(true));
    expect(requests.some((u) => u.searchParams.get('q') === 'J')).toBe(false);
    expect(requests.some((u) => u.searchParams.get('q') === 'Já')).toBe(false);
  });

  it('ADM-003 AC2: the typed name never reaches the address bar', async () => {
    fakeServer();
    const before = window.location.href;
    renderScreen();
    await rowOf('Mária Kováčová');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Hľadať hráča podľa mena' }), { target: { value: 'Mária' } });
    await waitFor(() => expect(screen.getByRole('searchbox')).toHaveValue('Mária'));
    expect(window.location.href).toBe(before);
    expect(window.location.search).not.toContain('M%C3%A1ria');
    expect(window.location.search).not.toContain('Mária');
  });

  it('ADM-003 AC2: a search with no hit says that no player matches', async () => {
    fakeServer();
    renderScreen();
    await rowOf('Mária Kováčová');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Hľadať hráča podľa mena' }), { target: { value: 'Xyzzy' } });
    expect(await screen.findByText('Nenašli sa žiadni hráči')).toBeInTheDocument();
    expect(screen.getByText('Skús iné meno alebo kategóriu.')).toBeInTheDocument();
  });

  it('ADM-003 AC2: choosing a division sends its id and shows only its players', async () => {
    const { requests } = fakeServer();
    renderScreen();
    await rowOf('Mária Kováčová');
    fireEvent.change(screen.getByRole('combobox', { name: 'Filtrovať podľa kategórie' }), { target: { value: 'd2' } });
    await waitFor(() => expect(requests.some((u) => u.searchParams.get('divisionId') === 'd2')).toBe(true));
    expect(await screen.findByText('Ján Varga')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Mária Kováčová')).toBeNull());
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
    await waitFor(() => expect(screen.queryByText('Ján Varga')).toBeNull());
    fireEvent.change(screen.getByRole('searchbox', { name: 'Hľadať hráča podľa mena' }), { target: { value: 'Ján' } });
    expect(await screen.findByText('Nenašli sa žiadni hráči')).toBeInTheDocument();
  });
});
