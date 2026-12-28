// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { PlayersScreen } from '../PlayersScreen';

// Synthetic players (docs/05-slovak.md): two club players (ADM-018), one SSTZ player and one of neither.
const PLAYERS = [
  { id: 'p1', name: 'Ján Varga', age: 12, sex: 'M', phone: null, email: null, status: 'active', source: 'admin', divisionId: null, clubPlayer: true, memberState: 'club' },
  { id: 'p2', name: 'Mária Kováčová', age: 34, sex: 'F', phone: null, email: null, status: 'active', source: 'qr', divisionId: null, clubPlayer: false, memberState: 'off' },
  { id: 'p3', name: 'Peter Novák', age: 40, sex: 'M', phone: null, email: null, status: 'active', source: 'qr', divisionId: null, clubPlayer: true, memberState: 'club' },
  { id: 'p4', name: 'Tomáš Baláž', age: 25, sex: 'M', phone: null, email: null, status: 'active', source: 'qr', divisionId: null, clubPlayer: false, memberState: 'sstz' },
];
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** The admin list route with the ADM-022 item 6 filter; every read's query string is kept for the test. */
function fakeServer() {
  const reads: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.pathname === '/api/public/tournament') return reply(200, { name: 'Rally Open', date: '2026-12-29', venue: 'Bratislava', divisions: [] });
    if (url.pathname === '/api/admin/players/duplicates') return reply(200, { pairs: [] });
    if (url.pathname === '/api/admin/players' && method === 'GET') {
      reads.push(url.search);
      const state = url.searchParams.get('state');
      const rows = state === null ? PLAYERS : PLAYERS.filter((player) => player.memberState === state);
      return reply(200, { players: rows.map((player) => ({ ...player })) });
    }
    if (url.pathname === '/api/admin/divisions') return reply(200, []);
    if (url.pathname.startsWith('/api/admin/divisions') || url.pathname.startsWith('/api/admin/tournament')) return reply(200, { divisions: [] });
    throw new Error(`unexpected ${method} ${url.pathname}`);
  }));
  return reads;
}

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><PlayersScreen /></QueryClientProvider>);
}

const table = () => screen.findByRole('table', { name: 'Zoznam hráčov turnaja' });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ADM-019 AC1, ADM-022 AC6: the players list has a filter by state, a count of each and the "Klub" badge', () => {
  it('ADM-019 AC1: a marked player carries the badge "Klub" next to their name and an unmarked one does not', async () => {
    fakeServer();
    renderScreen();
    const rows = within(await table()).getAllByRole('row');
    const varga = rows.find((row) => row.textContent?.includes('Ján Varga'))!;
    const kovacova = rows.find((row) => row.textContent?.includes('Mária Kováčová'))!;
    // The toggle in the row says "Klub" too, so the badge is looked for beside the name.
    const badgeOf = (row: HTMLElement) => row.querySelector('.admin-player-cell .admin-club-badge');
    expect(badgeOf(varga)).toHaveTextContent('Klub');
    expect(badgeOf(kovacova)).toBeNull();
  });

  it('ADM-022 AC6: the footer counts the players in each state over the whole tournament, not the shown rows', async () => {
    fakeServer();
    renderScreen();
    await table();
    fireEvent.change(screen.getByLabelText('Filtrovať podľa Off / Klub / SSTZ'), { target: { value: 'sstz' } });
    await waitFor(() => expect(screen.queryByText('Ján Varga')).toBeNull());
    for (const text of ['Off: 1', 'Klub: 2', 'SSTZ: 1']) expect(screen.getByText(text)).toBeInTheDocument();
  });

  it('ADM-019 AC1, ADM-022 AC6: the filter asks the server for one state only and the list shows just those players', async () => {
    const reads = fakeServer();
    renderScreen();
    await table();
    fireEvent.change(screen.getByLabelText('Filtrovať podľa Off / Klub / SSTZ'), { target: { value: 'club' } });
    await waitFor(() => expect(reads.some((search) => search.includes('state=club'))).toBe(true));
    await waitFor(() => expect(within(screen.getByRole('table', { name: 'Zoznam hráčov turnaja' })).queryByText('Mária Kováčová')).toBeNull());
    expect(screen.getByText('Ján Varga')).toBeInTheDocument();
    expect(screen.getByText('Peter Novák')).toBeInTheDocument();
    // Back to every player: the request carries no club filter at all.
    fireEvent.change(screen.getByLabelText('Filtrovať podľa Off / Klub / SSTZ'), { target: { value: '' } });
    await waitFor(() => expect(screen.getByText('Mária Kováčová')).toBeInTheDocument());
    expect(reads.filter((search) => !search.includes('state')).length).toBeGreaterThan(0);
  });
});
