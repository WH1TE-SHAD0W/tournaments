// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { PlayersScreen } from '../PlayersScreen';

// Synthetic players (docs/05-slovak.md).
const base = { age: 34, sex: 'F', phone: null, email: null, source: 'qr' };
const PLAYERS = [
  { ...base, id: 'p1', name: 'Ján Varga', status: 'active', divisionId: null as string | null, memberState: 'off' },
  { ...base, id: 'p2', name: 'Mária Kováčová', status: 'active', divisionId: 'd1' as string | null, memberState: 'club' },
  { ...base, id: 'p3', name: 'Peter Novák', status: 'withdrawn', divisionId: null as string | null, memberState: 'off' },
  { ...base, id: 'p4', name: 'Tomáš Baláž', status: 'active', divisionId: 'd2' as string | null, memberState: 'sstz' },
];
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function fakeServer(refuse = false, lostAnswer = false) {
  const db = PLAYERS.map((p) => ({ ...p }));
  const puts: Array<{ path: string; body: unknown; requestId: string | null }> = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.pathname === '/api/public/tournament') return reply(200, { name: 'Rally Open', date: '2026-12-29', venue: 'Bratislava', divisions: [] });
    if (url.pathname === '/api/admin/players/duplicates') return reply(200, { pairs: [] });
    if (url.pathname === '/api/admin/players' && method === 'GET') return reply(200, { players: db.map((p) => ({ ...p, clubPlayer: p.memberState === 'club' })) });
    const m = /^\/api\/admin\/players\/([^/]+)\/state$/.exec(url.pathname);
    if (m && method === 'PUT') {
      const body = JSON.parse(String(init?.body)) as { state: string };
      puts.push({ path: url.pathname, body, requestId: new Headers(init?.headers).get('X-Request-ID') });
      if (refuse) return reply(409, { code: 'INVALID_STATE', field: 'state' });
      const p = db.find((x) => x.id === m[1])!;
      p.memberState = body.state;
      p.divisionId = null;
      if (lostAnswer) throw new TypeError('Failed to fetch');
      return reply(200, { player: { ...p } });
    }
    if (url.pathname === '/api/admin/divisions') return reply(200, []);
    if (url.pathname.startsWith('/api/admin/divisions') || url.pathname.startsWith('/api/admin/tournament')) return reply(200, { divisions: [] });
    throw new Error(`unexpected ${method} ${url.pathname}`);
  }));
  return { puts };
}

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><PlayersScreen /></QueryClientProvider>);
}
const rowOf = async (name: string) => (await screen.findByText(name)).closest('tr')!;
const option = (row: HTMLElement, state: string) => within(row).getByRole('button', { name: new RegExp(`^${state}: `) });
const pressed = (row: HTMLElement) => ['Off', 'Klub', 'SSTZ'].filter((state) => option(row, state).getAttribute('aria-pressed') === 'true');

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ADM-022 AC1: the toggle Off / Klub / SSTZ in the players list', () => {
  it('ADM-022 AC1, ADM-018 AC1: each row shows its state, and one tap sets another with a request id', async () => {
    const { puts } = fakeServer();
    renderScreen();
    const row = await rowOf('Ján Varga');
    expect(within(row).getByRole('group', { name: 'Off / Klub / SSTZ: Ján Varga' })).toBeInTheDocument();
    expect(pressed(row)).toEqual(['Off']);
    expect(pressed(await rowOf('Mária Kováčová'))).toEqual(['Klub']);
    expect(pressed(await rowOf('Tomáš Baláž'))).toEqual(['SSTZ']);
    fireEvent.click(option(row, 'Klub'));
    await waitFor(() => expect(pressed(row)).toEqual(['Klub']));
    fireEvent.click(option(row, 'SSTZ'));
    fireEvent.click(within(row).getByRole('button', { name: 'Zmeniť na SSTZ' }));
    await waitFor(() => expect(pressed(row)).toEqual(['SSTZ']));
    fireEvent.click(option(row, 'SSTZ'));
    expect(puts).toEqual([
      { path: '/api/admin/players/p1/state', body: { state: 'club' }, requestId: expect.any(String) },
      { path: '/api/admin/players/p1/state', body: { state: 'sstz' }, requestId: expect.any(String) },
    ]);
  });

  it('ADM-022 AC3: a change to or from SSTZ asks first, also when the list shows no category; cancel changes nothing', async () => {
    const { puts } = fakeServer();
    renderScreen();
    const row = await rowOf('Mária Kováčová');
    fireEvent.click(option(row, 'SSTZ'));
    expect(within(row).getByText('Ak je hráč v kategórii, opustí ju aj svoju skupinu a jeho neodohraté zápasy sa vymažú.')).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Zrušiť' })).toHaveFocus();
    fireEvent.click(within(row).getByRole('button', { name: 'Zrušiť' }));
    expect(puts).toEqual([]);
    expect(option(row, 'SSTZ')).toHaveFocus();
    fireEvent.click(option(row, 'SSTZ'));
    fireEvent.click(within(row).getByRole('button', { name: 'Zmeniť na SSTZ' }));
    await waitFor(() => expect(pressed(row)).toEqual(['SSTZ']));
    expect(puts.map((p) => p.body)).toEqual([{ state: 'sstz' }]);
    fireEvent.click(option(await rowOf('Tomáš Baláž'), 'Off'));
    expect(screen.getByRole('button', { name: 'Zmeniť na Off' })).toBeInTheDocument();
    fireEvent.click(option(await rowOf('Ján Varga'), 'SSTZ'));
    expect(screen.getByRole('button', { name: 'Zmeniť na SSTZ' })).toBeInTheDocument();
  });

  it('ADM-022 AC4: a refused change says why in text and the state stays', async () => {
    fakeServer(true);
    renderScreen();
    const row = await rowOf('Mária Kováčová');
    fireEvent.click(option(row, 'SSTZ'));
    fireEvent.click(within(row).getByRole('button', { name: 'Zmeniť na SSTZ' }));
    expect(await within(row).findByRole('alert')).toHaveTextContent('Zmena sa nedá urobiť: hráč už hral, jeho skupina by zostala s menej ako dvoma hráčmi, alebo je pavúk jeho kategórie už potvrdený.');
    expect(pressed(row)).toEqual(['Klub']);
  });

  it('ADM-022 AC3: after a lost answer the list is read again, and the failure text goes when the change was saved', async () => {
    fakeServer(false, true);
    renderScreen();
    const row = await rowOf('Ján Varga');
    fireEvent.click(option(row, 'Klub'));
    await waitFor(() => expect(pressed(row)).toEqual(['Klub']));
    expect(within(row).queryByRole('alert')).toBeNull();
  });

  it('ADM-018 Default: after the bracket is confirmed a change between Off and Klub is refused in text', async () => {
    fakeServer(true);
    renderScreen();
    const row = await rowOf('Mária Kováčová');
    fireEvent.click(option(row, 'Off'));
    expect(await within(row).findByRole('alert')).toHaveTextContent('Po potvrdení pavúka sa to už zmeniť nedá.');
    expect(pressed(row)).toEqual(['Klub']);
  });

  it('ADM-022 AC2: a withdrawn player cannot be set to SSTZ', async () => {
    fakeServer();
    renderScreen();
    const row = await rowOf('Peter Novák');
    expect(option(row, 'SSTZ')).toBeDisabled();
    expect(option(row, 'Klub')).toBeEnabled();
  });
});
