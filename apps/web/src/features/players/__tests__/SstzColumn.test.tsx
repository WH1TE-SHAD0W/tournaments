// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PlayersScreen } from '../PlayersScreen';
import '@/lib/i18n';
import playersSk from '@/locales/sk/players.json';
import { VERIFICATIONS, type DetectionMark, type Verification } from '../players-api';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, params, search, children, ...rest }: { to: string; params: { tournamentId: string }; search: { player: string }; children: React.ReactNode }) => (
    <a href={`${to.replace('$tournamentId', params.tournamentId)}?player=${search.player}`} {...rest}>
      {children}
    </a>
  ),
}));

const player = (id: string, name: string, detection: Partial<DetectionMark>) => ({
  id,
  name,
  age: 30,
  sex: 'M',
  status: 'active',
  source: 'qr',
  divisionId: null,
  phone: null,
  email: null,
  createdAt: null,
  memberState: 'off',
  detection: { flag: null, verification: 'unchecked', confirmed: false, ...detection },
});

let players: ReturnType<typeof player>[];
const asked: string[] = [];

beforeEach(() => {
  asked.length = 0;
  players = [
    player('p1', 'Ján Vlček', { flag: 'clear', verification: 'found' }),
    player('p2', 'Mária Kováčová', { flag: 'unclear', verification: 'found' }),
    player('p3', 'Peter Novák', { verification: 'waiting' }),
    player('p4', 'Lucia Sokolová', { verification: 'licence_inactive', confirmed: true }),
    player('p5', 'Martin Tomčík', { verification: 'not_found' }),
  ];
  window.history.pushState({}, '', '/admin/t/t1/players');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL) => {
      const url = new URL(String(input), 'http://x');
      asked.push(url.pathname + url.search);
      let body: unknown = [];
      if (url.pathname.endsWith('/players')) {
        const q = url.searchParams.get('q');
        body = { players: players.filter((p) => !q || p.name.includes(q)) };
      } else if (url.pathname.endsWith('/duplicates')) body = { pairs: [] };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function show() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PlayersScreen />
    </QueryClientProvider>,
  );
  await screen.findByRole('table');
}
const rowOf = (name: string) => screen.getAllByRole('row').find((row) => row.textContent?.includes(name))!;
const names = () => screen.getAllByRole('row').slice(1).map((row) => row.querySelector('strong')?.textContent);
const filter = () => screen.getByRole('combobox', { name: 'Filtrovať podľa overenia SSTZ' });

describe('DET-007 and ADM-003 item 9: the SSTZ flag and the column "Overenie SSTZ" in the players list', () => {
  it('DET-007 AC1: a red flag "SSTZ" or "SSTZ?" beside the name opens the player in "Detekcie"', async () => {
    await show();
    const clear = within(rowOf('Ján Vlček')).getByRole('link', { name: 'SSTZ: Ján Vlček, otvoriť v Detekciách' });
    expect(clear.textContent).toBe('SSTZ');
    expect(clear.getAttribute('href')).toBe('/admin/t/t1/detections?player=p1');
    expect(clear.className).toBe('admin-sstz-flag');
    expect(within(rowOf('Mária Kováčová')).getByRole('link', { name: /^SSTZ\?: / }).textContent).toBe('SSTZ?');
  });

  it('DET-007 AC2, AC4, AC7: a verified player has the orange "SSTZ ✓", its own count and "Overený ✓"', async () => {
    players.push(player('p6', 'Jozef Hruška', { verification: 'verified' }));
    await show();
    const flag = within(rowOf('Jozef Hruška')).getByRole('link', { name: /^SSTZ ✓: / });
    expect(flag.className).toContain('admin-sstz-verified');
    expect(rowOf('Jozef Hruška').querySelector('.admin-sstz-value')!.textContent).toBe('Overený ✓');
    expect(screen.getByText('Oranžové SSTZ: 1')).toBeTruthy();
    expect(screen.getByText('Červené SSTZ: 2')).toBeTruthy();
  });

  it('DET-007 AC3, AC5, AC6: no flag without an open detection; the flag changes nothing on the row', async () => {
    await show();
    for (const name of ['Peter Novák', 'Lucia Sokolová', 'Martin Tomčík']) expect(rowOf(name).querySelector('.admin-sstz-flag')).toBeNull();
    expect(within(rowOf('Ján Vlček')).getByRole('button', { name: /Off/ }).getAttribute('aria-pressed')).toBe('true');
  });

  it('DET-007 AC4, ADM-003 AC9: the number of red flags, and the filter by one value together with the search', async () => {
    await show();
    expect(screen.getByText('Červené SSTZ: 2')).toBeTruthy();
    fireEvent.change(filter(), { target: { value: 'found' } });
    expect(names()).toEqual(['Ján Vlček', 'Mária Kováčová']);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Mária' } });
    await waitFor(() => expect(names()).toEqual(['Mária Kováčová']));
    expect(screen.getByText('Červené SSTZ: 2')).toBeTruthy();
  });

  it('DET-007 AC7: every player has the column value, a tap opens "Detekcie", and a confirmed one with an inactive licence has "✓"', async () => {
    await show();
    const value = (name: string) => rowOf(name).querySelector('.admin-sstz-value')!;
    expect(value('Ján Vlček').textContent).toBe('Nájdený');
    expect(value('Ján Vlček').className).toContain('admin-sstz-found');
    expect(value('Peter Novák').textContent).toBe('Čaká');
    expect(value('Lucia Sokolová').textContent).toBe('Neaktívna licencia ✓');
    expect(value('Martin Tomčík').textContent).toBe('Nenájdený');
    expect(value('Martin Tomčík').getAttribute('href')).toBe('/admin/t/t1/detections?player=p5');
    const texts = playersSk.detection.value as Record<Verification, string>;
    expect(VERIFICATIONS.map((v) => texts[v])).toEqual([
      'Neoverované', 'Čaká', 'Skontrolovať ručne', 'Nenájdený', 'Nájdený', 'Neaktívna licencia', 'Neznáma licencia', 'Zamietnutý', 'Overený ✓',
    ]);
  });

  it('DET-007 AC7, ADM-003 AC7: the column sorts in the order of the spec table', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'OVERENIE SSTZ' }));
    expect(names()).toEqual(['Peter Novák', 'Martin Tomčík', 'Ján Vlček', 'Mária Kováčová', 'Lucia Sokolová']);
  });

  it('DET-007 AC7: the list is read again while a check waits, so the value changes without a reload', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await show();
    players[2] = player('p3', 'Peter Novák', { verification: 'not_found' });
    await vi.advanceTimersByTimeAsync(5_500);
    await waitFor(() => expect(rowOf('Peter Novák').querySelector('.admin-sstz-value')!.textContent).toBe('Nenájdený'));
  });
});
