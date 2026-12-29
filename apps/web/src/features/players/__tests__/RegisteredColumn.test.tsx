// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { formatRegistered } from '@/lib/format';
import { PlayersScreen } from '../PlayersScreen';

const YEAR = new Date().getFullYear();
// Synthetic Slovak sample names (docs/05-slovak.md). Times without a zone, so they read the same on every machine.
const player = (id: string, name: string, createdAt: string | null) => ({
  id, name, age: 30, sex: 'M', phone: null, email: null, status: 'active', source: 'qr', divisionId: null, isDuplicate: false, createdAt, updatedAt: null,
});
const PLAYERS = [
  player('p1', 'Adam Bielik', `${YEAR}-03-28T14:05:00`),
  player('p2', 'Boris Kučera', `${YEAR - 1}-12-30T09:00:00`),
  player('p3', 'Cyril Varga', `${YEAR}-03-04T08:07:00`),
  player('p4', 'Dana Nováková', null),
];
const reply = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

describe('ADM-003 AC10: the "Registrovaný" column', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('ADM-003 AC10, I18N-003: day, month and time in Slovak, with the year only when it is not this year', () => {
    const now = new Date('2026-12-29T12:00:00');
    expect(formatRegistered('2026-12-28T14:05:00', now)).toBe('28. 12. 14:05');
    expect(formatRegistered('2025-12-28T14:05:00', now)).toBe('28. 12. 2025 14:05');
  });

  it('ADM-003 AC10: the column shows each time and its header sorts both ways, a missing time last', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = new URL(input instanceof Request ? input.url : String(input), 'http://localhost');
      if (url.pathname === '/api/public/tournament') return reply({ name: 'Rally Open', date: '2026-12-29', venue: 'Bratislava', divisions: [] });
      if (url.pathname === '/api/admin/players/duplicates') return reply({ pairs: [] });
      if (url.pathname !== '/api/admin/players') throw new Error(`unexpected ${url.pathname}`);
      return reply({ players: PLAYERS });
    }));
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <PlayersScreen />
      </QueryClientProvider>,
    );
    const table = await screen.findByRole('table');
    const rows = () => within(table).getAllByRole('row').slice(1);
    const names = () => rows().map((row) => PLAYERS.find((p) => row.textContent!.includes(p.name))!.name);
    const header = within(table).getByRole('columnheader', { name: 'REGISTROVANÝ' });
    const column = within(table).getAllByRole('columnheader').indexOf(header);
    expect(rows().map((row) => within(row).getAllByRole('cell')[column]!.textContent)).toEqual([
      '28. 3. 14:05', `30. 12. ${YEAR - 1} 9:00`, '4. 3. 8:07', '—nie je uvedené',
    ]);

    fireEvent.click(within(header).getByRole('button'));
    expect(header).toHaveAttribute('aria-sort', 'ascending');
    expect(names()).toEqual(['Boris Kučera', 'Cyril Varga', 'Adam Bielik', 'Dana Nováková']);
    fireEvent.click(within(header).getByRole('button'));
    expect(header).toHaveAttribute('aria-sort', 'descending');
    expect(names()).toEqual(['Adam Bielik', 'Cyril Varga', 'Boris Kučera', 'Dana Nováková']);
  });
});
