// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { PlayersScreen } from '../PlayersScreen';

// Synthetic Slovak sample names (docs/05-slovak.md).
const player = (id: string, name: string, age: number, status = 'active') => ({
  id, name, age, sex: 'M', phone: null, email: null, status, source: 'qr', divisionId: null, isDuplicate: false, createdAt: '2026-12-01', updatedAt: '2026-12-01',
});
// In name order, as the server sends the list.
const PLAYERS = [player('p2', 'Adam Bielik', 30), player('p3', 'Boris Kučera', 20), player('p1', 'Cyril Varga', 40), player('p4', 'Dana Nováková', 10, 'withdrawn')];

const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

/** The admin list as the server answers it for the filters these tests use; records each list request. */
function fakeServer() {
  const gets: URL[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : String(input), 'http://localhost');
    if (url.pathname === '/api/public/tournament') return reply({ name: 'Rally Open', date: '2026-12-29', venue: 'Bratislava', divisions: [{ id: 'd1', name: 'Muži 18–35', stage: 'groups' }] });
    if (url.pathname === '/api/admin/players/duplicates') return reply({ pairs: [] });
    if (url.pathname !== '/api/admin/players') throw new Error(`unexpected ${url.pathname}`);
    gets.push(url);
    const status = url.searchParams.get('status');
    const q = url.searchParams.get('q')?.toLowerCase();
    return reply({ players: PLAYERS.filter((p) => (!status || p.status === status) && (!q || p.name.toLowerCase().includes(q))) });
  }));
  return gets;
}

const renderScreen = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PlayersScreen />
    </QueryClientProvider>,
  );

const table = () => screen.getByRole('table');
const shown = () => within(table()).getAllByRole('row').slice(1).map((row) => PLAYERS.find((p) => row.textContent!.includes(p.name))!.name);
const header = (name: string) => within(table()).getByRole('columnheader', { name });
const tap = (name: string) => fireEvent.click(within(header(name)).getByRole('button', { name }));
const pick = (label: string, value: string) => fireEvent.change(screen.getByRole('combobox', { name: label }), { target: { value } });
const BY_NAME = ['Adam Bielik', 'Boris Kučera', 'Cyril Varga', 'Dana Nováková'];

describe('ADM-003 AC6 and AC7: the status filter and the sortable headers', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('ADM-003 AC1, AC7: the list opens sorted by name; each header is a button and only the sorted one has aria-sort', async () => {
    fakeServer();
    renderScreen();
    await screen.findByRole('table');
    expect(shown()).toEqual(BY_NAME);
    expect(header('HRÁČ')).toHaveAttribute('aria-sort', 'ascending');
    for (const column of ['PRÍTOMNOSŤ', 'VEK', 'POHLAVIE', 'STAV', 'ZDROJ', 'KATEGÓRIA', 'FÁZA']) {
      expect(within(header(column)).getByRole('button', { name: column })).toBeInTheDocument();
      expect(header(column)).not.toHaveAttribute('aria-sort');
    }
    tap('HRÁČ');
    expect(header('HRÁČ')).toHaveAttribute('aria-sort', 'descending');
    expect(shown()).toEqual([...BY_NAME].reverse());
    tap('VEK');
    expect(header('VEK')).toHaveAttribute('aria-sort', 'ascending');
    expect(header('HRÁČ')).not.toHaveAttribute('aria-sort');
    expect(shown()).toEqual(['Dana Nováková', 'Boris Kučera', 'Adam Bielik', 'Cyril Varga']);
  });

  it('ADM-003 AC6, AC7: the status filter is sent with the search, and the order and the ticked rows stay', async () => {
    const gets = fakeServer();
    renderScreen();
    await screen.findByRole('table');
    tap('VEK');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Vybrať hráča Cyril Varga' }));
    expect(screen.getByRole('checkbox', { name: 'Vybrať hráča Cyril Varga' })).toBeChecked();

    pick('Filtrovať podľa stavu', 'active');
    await waitFor(() => expect(shown()).toEqual(['Boris Kučera', 'Adam Bielik', 'Cyril Varga']));
    expect(gets.at(-1)!.searchParams.get('status')).toBe('active');
    expect(screen.getByRole('checkbox', { name: 'Vybrať hráča Cyril Varga' })).toBeChecked();

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ri' } });
    await waitFor(() => expect(shown()).toEqual(['Boris Kučera', 'Cyril Varga']));
    expect(gets.at(-1)!.searchParams.get('status')).toBe('active');
    expect(header('VEK')).toHaveAttribute('aria-sort', 'ascending');

    // Nothing matches, so the table is gone; the order is still there when rows come back.
    pick('Filtrovať podľa stavu', 'pending');
    await waitFor(() => expect(screen.queryByRole('table')).not.toBeInTheDocument());
    pick('Filtrovať podľa stavu', '');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });
    await waitFor(() => expect(shown()).toEqual(['Dana Nováková', 'Boris Kučera', 'Adam Bielik', 'Cyril Varga']));
  });

  it('ADM-003 AC7: ticked rows stay ticked after sorting, both ways', async () => {
    fakeServer();
    renderScreen();
    await screen.findByRole('table');
    const box = (name: string) => screen.getByRole('checkbox', { name: `Vybrať hráča ${name}` });
    fireEvent.click(box('Cyril Varga'));
    for (const direction of ['ascending', 'descending']) {
      tap('VEK');
      expect(header('VEK')).toHaveAttribute('aria-sort', direction);
      expect(box('Cyril Varga')).toBeChecked();
      expect(box('Adam Bielik')).not.toBeChecked();
      expect(box('Boris Kučera')).not.toBeChecked();
    }
  });

  it('ADM-003 AC6: the search and all four filters go out together', async () => {
    const gets = fakeServer();
    renderScreen();
    await screen.findByRole('table');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ri' } });
    pick('Filtrovať podľa kategórie', 'd1');
    pick('Filtrovať podľa Off / Klub / SSTZ', 'club');
    pick('Filtrovať podľa prítomnosti', 'present');
    pick('Filtrovať podľa stavu', 'active');
    await waitFor(() =>
      expect(gets.map((url) => Object.fromEntries(url.searchParams))).toContainEqual({ q: 'ri', divisionId: 'd1', state: 'club', arrived: 'true', status: 'active' }),
    );
  });

  it('ADM-003 AC6: the status filter offers all and the four statuses', async () => {
    fakeServer();
    renderScreen();
    const options = within(screen.getByRole('combobox', { name: 'Filtrovať podľa stavu' })).getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['Všetky stavy', 'Aktívny', 'Čaká na schválenie', 'Na čakacej listine', 'Odhlásený']);
  });

  it('ADM-003 AC7: leaving the screen returns to the order by name', async () => {
    fakeServer();
    const first = renderScreen();
    await screen.findByRole('table');
    tap('VEK');
    first.unmount();
    renderScreen();
    await screen.findByRole('table');
    expect(header('HRÁČ')).toHaveAttribute('aria-sort', 'ascending');
    expect(shown()).toEqual(BY_NAME);
  });
});
