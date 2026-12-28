// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import i18n from '@/lib/i18n';
import { DivisionsScreen } from '../DivisionsScreen';
import { poolSearch } from '../pool-search';
import { placeByRange } from '../timeline-model';
import { listedDivisions } from '../divisions-model';

// DIV-015 on the divisions screen. Synthetic data only.
const pid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
// The same names and ranges in both pools: not an overlap, and no category takes the other pool's players.
const divisions = [
  { id: 'r-muzi', name: 'Muži', minAge: 18, maxAge: 120, sexRule: 'any', stage: 'pool', phase: 1, pool: 'regular' },
  { id: 's-muzi', name: 'Muži', minAge: 18, maxAge: 120, sexRule: 'any', stage: 'pool', phase: 1, pool: 'sstz' },
];
const player = (n: number, memberState: 'off' | 'club' | 'sstz', extra: Record<string, unknown> = {}) => ({
  id: pid(n), name: 'Test', status: 'active', divisionId: null, age: 30, sex: 'M', phase: 1, divisionManual: false,
  clubPlayer: memberState === 'club', memberState, arrivedAt: '2026-12-29T07:30:00.000Z', ...extra,
});
const players = [player(1, 'off'), player(2, 'club'), player(3, 'off'), player(4, 'sstz'), player(5, 'sstz', { status: 'withdrawn' })];

let calls: Array<{ method: string; path: string; body: unknown }> = [];
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function fakeServer(list: unknown[] = divisions) {
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(raw, 'http://localhost').pathname;
    const method = (init?.method ?? 'GET').toUpperCase();
    calls.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (method === 'GET' && path === '/api/admin/divisions') return reply(200, list);
    if (method === 'GET' && path === '/api/admin/players') return reply(200, { players });
    if (method === 'POST' && path === '/api/admin/divisions/next-phase') return reply(201, { phase: 2, movedPlayerCount: 1, movedDivisionCount: 1, createdDivisionId: null });
    if (method === 'POST' && path === '/api/admin/divisions') return reply(201, {});
    throw new Error(`unexpected ${method} ${path}`);
  }));
}

function renderScreen(props: Parameters<typeof DivisionsScreen>[0] = {}) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DivisionsScreen {...props} />
    </QueryClientProvider>,
  );
}

const statValue = (label: string) => within(screen.getByTestId('phase-stats')).getByText(label).closest('article')?.querySelector('strong')?.textContent;
const toggle = (side: 'regular' | 'sstz') => screen.getByTestId(`pool-toggle-${side}`);
const cardIds = () => [...document.querySelectorAll('.admin-division-card')].map((card) => card.id);

describe('DIV-015: the categories screen works with two pools', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('DIV-015 AC2, DIV-001 AC12, DIV-012 AC6: "Bežní / SSTZ" shows each pool\'s active players and switches the stats and the cards', async () => {
    fakeServer();
    renderScreen();
    await waitFor(() => expect(toggle('regular')).toHaveTextContent('Bežní (3)'));
    expect(toggle('sstz')).toHaveTextContent('SSTZ (1)');
    expect(toggle('regular')).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(statValue('Registrovaní')).toBe('3'));
    expect(cardIds()).toHaveLength(1);
    expect(cardIds()[0]).toContain('r-muzi');

    fireEvent.click(toggle('sstz'));
    expect(toggle('sstz')).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(statValue('Registrovaní')).toBe('1'));
    expect(statValue('Priradení')).toBe('1');
    expect(cardIds()).toHaveLength(1);
    expect(cardIds()[0]).toContain('s-muzi');
  });

  it('DIV-015 AC2: the pool comes from and goes to the address; without it the screen opens on "Bežní"', async () => {
    fakeServer();
    const changed = vi.fn();
    renderScreen({ pool: 'sstz', onPoolChange: changed });
    await waitFor(() => expect(statValue('Registrovaní')).toBe('1'));
    fireEvent.click(toggle('regular'));
    expect(changed).toHaveBeenCalledWith('regular');
    expect(poolSearch({ pool: 'sstz' })).toEqual({ pool: 'sstz' });
    expect(poolSearch({})).toEqual({});
    expect(poolSearch({ pool: 'other' })).toEqual({});
  });

  it('DIV-015 AC5: "Vytvoriť ďalšiu fázu" is sent for the pool on screen', async () => {
    fakeServer();
    renderScreen({ pool: 'sstz' });
    const next = await screen.findByRole('button', { name: 'Vytvoriť ďalšiu fázu' });
    await waitFor(() => expect(next).toBeEnabled());
    fireEvent.click(next);
    fireEvent.click(await screen.findByRole('button', { name: 'Vytvoriť fázu' }));
    await waitFor(() => expect(calls.find((c) => c.path.endsWith('/next-phase'))?.body).toEqual({ pool: 'sstz' }));
  });

  it('DIV-015 AC3: a category created on the SSTZ timeline is sent with that pool; the SSTZ pool starts with none', async () => {
    fakeServer([divisions[0]]);
    renderScreen({ pool: 'sstz' });
    await waitFor(() => expect(statValue('Nepriradení')).toBe('1'));
    expect(cardIds()).toEqual([]);
    fireEvent.click(await screen.findByTestId('age-timeline-gap'));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ pool: 'sstz', phase: 1 }));
  });

  it('DIV-015 AC2: the toggle waits while a change is being saved, so its answer is not lost', async () => {
    fakeServer([divisions[0]]);
    let answer: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const plain = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (init?.method?.toUpperCase() === 'POST') await held;
      return plain(input, init);
    }));
    renderScreen({ pool: 'sstz' });
    fireEvent.click(await screen.findByTestId('age-timeline-gap'));
    await waitFor(() => expect(toggle('regular')).toBeDisabled());
    answer();
    await waitFor(() => expect(toggle('regular')).toBeEnabled());
  });

  it('DIV-015 AC3: a start counts only the players of the category\'s own pool', () => {
    const rules = divisions.map((d) => ({ ...d, sexRule: 'any' as const, stage: 'pool' as const, pool: d.pool as 'regular' | 'sstz' }));
    const counted = [
      { id: 'a', divisionId: null, status: 'active', age: 30, sex: 'M', arrived: true },
      { id: 'b', divisionId: null, status: 'active', age: 30, sex: 'M', arrived: true, pool: 'sstz' as const },
    ];
    expect([...placeByRange(rules, counted)]).toEqual([['a', 'r-muzi'], ['b', 's-muzi']]);
  });
});

describe('DIV-015 AC8: the console pages that list both pools', () => {
  it('DIV-015 AC8: normal categories first, then the SSTZ ones named with the pool; the input keeps its names', () => {
    const list = [
      { id: 's', name: 'Deti', minAge: 0, sexRule: 'any' as const, pool: 'sstz' as const },
      { id: 'm', name: 'Muži', minAge: 18, sexRule: 'male' as const, pool: 'regular' as const },
      { id: 'd', name: 'Deti', minAge: 0, sexRule: 'any' as const },
    ];
    expect(listedDivisions(list).map((d) => [d.id, d.name])).toEqual([['d', 'Deti'], ['m', 'Muži'], ['s', 'SSTZ · Deti']]);
    expect(list[0]!.name).toBe('Deti');
  });
});
