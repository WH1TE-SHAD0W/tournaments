// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { formatTime } from '@/lib/format';
import { PlayersScreen } from '../PlayersScreen';

// Synthetic players (docs/05-slovak.md).
const TIME = '2026-12-29T07:42:00.000Z';
const person = (id: string, name: string, status = 'active', arrivedAt: string | null = null) => ({ id, name, age: 31, sex: 'M', phone: null, email: null, status, source: 'qr', divisionId: null, arrivedAt, deleted: false });
const PLAYERS = [
  person('p1', 'Ján Varga'),
  person('p2', 'Mária Kováčová', 'active', TIME),
  person('p3', 'Peter Novák', 'pending'),
  person('p4', 'Lucia Sokolová', 'waitlist'),
  person('p5', 'Martin Tomčík', 'withdrawn', TIME),
  { ...person('p6', 'Anonymný hráč'), deleted: true }, // PRV-004: counts nowhere, has no button
];
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function fakeServer(refusal?: { status: number; code: string }) {
  const db = PLAYERS.map((p) => ({ ...p }));
  const puts: Array<{ path: string; body: unknown; requestId: string | null }> = [];
  const reads: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url, 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.pathname === '/api/public/tournament') return reply(200, { name: 'Rally Open', date: '2026-12-29', venue: 'Bratislava', divisions: [] });
    if (url.pathname === '/api/admin/players/duplicates') return reply(200, { pairs: [] });
    if (url.pathname === '/api/admin/players' && method === 'GET') {
      reads.push(url.search);
      const arrived = url.searchParams.get('arrived');
      return reply(200, { players: db.filter((p) => arrived === null || (p.status === 'active' && !p.deleted && (p.arrivedAt !== null) === (arrived === 'true'))) });
    }
    const m = /^\/api\/admin\/players\/([^/]+)\/arrived$/.exec(url.pathname);
    if (m && method === 'PUT') {
      const body = JSON.parse(String(init?.body)) as { arrived: boolean };
      puts.push({ path: url.pathname, body, requestId: new Headers(init?.headers).get('X-Request-ID') });
      const p = db.find((x) => x.id === m[1])!;
      if (refusal) {
        if (refusal.status === 409) p.status = 'withdrawn';
        return reply(refusal.status, { code: refusal.code, field: 'arrived' });
      }
      p.arrivedAt = body.arrived ? TIME : null;
      return reply(200, { player: { ...p } });
    }
    throw new Error(`unexpected ${method} ${url.pathname}`);
  }));
  return { puts, reads };
}

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><PlayersScreen /></QueryClientProvider>);
}
const table = () => screen.findByRole('table', { name: 'Zoznam hráčov turnaja' });
const rowOf = async (name: string) => (await within(await table()).findByText(name)).closest('tr')!;
const tick = (row: HTMLElement) => within(row).getByRole('button', { name: /^Prítomný/ });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ADM-021: the "Prítomný" button in the players list', () => {
  it('ADM-021 AC1, ADM-003 AC1: one tap marks the player and shows the arrival time, another takes it back; no dialog asks', async () => {
    const { puts } = fakeServer();
    renderScreen();
    const row = await rowOf('Ján Varga');
    expect(tick(row)).toHaveAttribute('aria-pressed', 'false');
    expect(tick(row)).toHaveTextContent(/^Prítomný$/);
    fireEvent.click(tick(row));
    await waitFor(() => expect(tick(row)).toHaveAttribute('aria-pressed', 'true'));
    // Default: the state in text and the time in hours and minutes.
    expect(tick(row)).toHaveTextContent(`Prítomný${formatTime(TIME)}`);
    expect(tick(row)).toHaveAccessibleName(`Prítomný od ${formatTime(TIME)}: Ján Varga`);
    await waitFor(() => expect(tick(row)).toBeEnabled());
    fireEvent.click(tick(row));
    await waitFor(() => expect(tick(row)).toHaveAttribute('aria-pressed', 'false'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(puts.map((p) => [p.path, p.body])).toEqual([
      ['/api/admin/players/p1/arrived', { arrived: true }],
      ['/api/admin/players/p1/arrived', { arrived: false }],
    ]);
    expect(new Set(puts.map((p) => p.requestId)).size).toBe(2);
  });

  it('ADM-021 AC3: only an active player has the button', async () => {
    fakeServer();
    renderScreen();
    expect(tick(await rowOf('Mária Kováčová'))).toHaveAttribute('aria-pressed', 'true');
    for (const name of ['Peter Novák', 'Lucia Sokolová', 'Martin Tomčík', 'Anonymný hráč']) {
      expect(within(await rowOf(name)).queryByRole('button', { name: /^Prítomný/ })).toBeNull();
    }
  });

  it('ADM-021 AC5: the counter shows present and all active players, follows a tick and ignores the filters', async () => {
    fakeServer();
    renderScreen();
    await table();
    expect(await screen.findByText('Prítomní 1 / 2')).toBeInTheDocument();
    fireEvent.click(tick(await rowOf('Ján Varga')));
    expect(await screen.findByText('Prítomní 2 / 2')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Filtrovať podľa prítomnosti'), { target: { value: 'missing' } });
    expect(await screen.findByText('Nenašli sa žiadni hráči')).toBeInTheDocument();
    expect(screen.getByText('Prítomní 2 / 2')).toBeInTheDocument();
  });

  it('ADM-003 AC6: the attendance filter asks the server for the present, the missing or all players', async () => {
    const { reads } = fakeServer();
    renderScreen();
    await table();
    const filter = screen.getByLabelText('Filtrovať podľa prítomnosti');
    expect(within(filter).getAllByRole('option').map((o) => o.textContent)).toEqual(['Prítomní aj neprítomní', 'Len prítomní', 'Len neprítomní']);
    fireEvent.change(filter, { target: { value: 'present' } });
    await waitFor(async () => expect(within(await table()).queryByText('Ján Varga')).toBeNull());
    expect(within(await table()).getByText('Mária Kováčová')).toBeInTheDocument();
    fireEvent.change(filter, { target: { value: 'missing' } });
    await waitFor(async () => expect(within(await table()).queryByText('Mária Kováčová')).toBeNull());
    expect(within(await table()).getByText('Ján Varga')).toBeInTheDocument();
    fireEvent.change(filter, { target: { value: '' } });
    await waitFor(async () => expect(within(await table()).getAllByRole('row')).toHaveLength(7));
    expect(reads).toEqual(expect.arrayContaining(['', '?arrived=true', '?arrived=false']));
  });

  it('ADM-021 AC3: a refusal reads the list again, so a player withdrawn meanwhile loses the button', async () => {
    fakeServer({ status: 409, code: 'INVALID_STATE' });
    renderScreen();
    fireEvent.click(tick(await rowOf('Ján Varga')));
    await waitFor(async () => expect(within(await rowOf('Ján Varga')).queryByRole('button', { name: /^Prítomný/ })).toBeNull());
  });

  it('ADM-021 AC1: a failed tick says so under the button and the state stays', async () => {
    const { puts } = fakeServer({ status: 503, code: 'SERVER_BUSY' });
    renderScreen();
    const row = await rowOf('Mária Kováčová');
    fireEvent.click(tick(row));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(await within(row).findByRole('alert')).not.toBeEmptyDOMElement();
    expect(tick(row)).toHaveAttribute('aria-pressed', 'true');
  });
});
