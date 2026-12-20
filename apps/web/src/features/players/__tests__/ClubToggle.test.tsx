// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { PlayersScreen } from '../PlayersScreen';

// Synthetic players (docs/05-slovak.md).
const PLAYERS = [
  { id: 'p1', name: 'Ján Varga', age: 12, sex: 'M', phone: null, email: null, status: 'active', source: 'admin', divisionId: null, clubPlayer: false },
  { id: 'p2', name: 'Mária Kováčová', age: 34, sex: 'F', phone: null, email: null, status: 'active', source: 'qr', divisionId: null, clubPlayer: true },
];
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function fakeServer(refuse = false) {
  const db = PLAYERS.map((p) => ({ ...p }));
  const puts: Array<{ path: string; body: unknown; requestId: string | null }> = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw, 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.pathname === '/api/public/tournament') return reply(200, { name: 'Rally Open', date: '2026-12-29', venue: 'Bratislava', divisions: [] });
    if (url.pathname === '/api/admin/players/duplicates') return reply(200, { pairs: [] });
    if (url.pathname === '/api/admin/players' && method === 'GET') return reply(200, { players: db.map((p) => ({ ...p })) });
    const m = /^\/api\/admin\/players\/([^/]+)\/club-player$/.exec(url.pathname);
    if (m && method === 'PUT') {
      const body = JSON.parse(String(init?.body)) as { clubPlayer: boolean };
      puts.push({ path: url.pathname, body, requestId: new Headers(init?.headers).get('X-Request-ID') });
      if (refuse) return reply(409, { code: 'INVALID_STATE', field: 'clubPlayer' });
      const p = db.find((x) => x.id === m[1])!;
      p.clubPlayer = body.clubPlayer;
      return reply(200, { player: { ...p } });
    }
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

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ADM-018 AC1: the admin marks or unmarks a club player in the players list', () => {
  it('ADM-018 AC1: the toggle shows the state and marks a player with a request id; the row then shows the chip', async () => {
    const { puts } = fakeServer();
    renderScreen();
    const row = await rowOf('Ján Varga');
    const toggle = within(row).getByRole('button', { name: 'Registrovaný hráč klubu: Ján Varga' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(within(await rowOf('Mária Kováčová')).getByRole('button', { name: 'Registrovaný hráč klubu: Mária Kováčová' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(toggle);
    await waitFor(() => expect(within(row).getByRole('button', { name: 'Registrovaný hráč klubu: Ján Varga' })).toHaveAttribute('aria-pressed', 'true'));
    expect(puts).toEqual([{ path: '/api/admin/players/p1/club-player', body: { clubPlayer: true }, requestId: expect.any(String) }]);
    expect(within(row).getByText('Registrovaný hráč klubu', { selector: '.admin-division-chip' })).toBeTruthy();
  });

  it('ADM-018 Default: after the bracket is confirmed the refusal is said in text and the state stays', async () => {
    fakeServer(true);
    renderScreen();
    const row = await rowOf('Ján Varga');
    fireEvent.click(within(row).getByRole('button', { name: 'Registrovaný hráč klubu: Ján Varga' }));
    expect(await within(row).findByRole('alert')).toHaveTextContent('Po potvrdení pavúka sa to už zmeniť nedá.');
    expect(within(row).getByRole('button', { name: 'Registrovaný hráč klubu: Ján Varga' })).toHaveAttribute('aria-pressed', 'false');
  });
});
