// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { PlayersScreen } from '../PlayersScreen';

// Synthetic Slovak sample names (docs/05-slovak.md).
const player = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id, name, age: 10, sex: 'M', phone: null, email: null, status: 'active', source: 'qr', divisionId: null as string | null, inGroup: false, isDuplicate: false, arrivedAt: '2026-12-29T08:00:00.000Z', createdAt: '2026-12-01', updatedAt: '2026-12-01', ...extra,
});
const category = (stage: string) => ({ id: 'd1', name: 'Deti', minAge: 0, maxAge: 17, sexRule: 'any', stage, phase: 1 });
const GROUPS = [{ id: 'g1', name: 'Skupina A', locked: false }, { id: 'g2', name: 'Skupina B', locked: false }];

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** `publicStage` is what the bar knows of the category; the server's own stage decides the move (DIV-014 item 3). */
function fakeServer(opts: { publicStage?: string; categoriesFail?: boolean } = {}) {
  const db = [player('p1', 'Adam Bielik', { divisionId: 'd1', inGroup: true }), player('p2', 'Boris Kučera'), player('p3', 'Cyril Varga', { divisionId: 'd1' }), player('p4', 'Dana Nováková', { arrivedAt: null })];
  const moves: Record<string, unknown>[] = [];
  const state = { publicStage: opts.publicStage ?? 'started', categoriesFail: opts.categoriesFail ?? false };
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), 'http://localhost');
    if (url.pathname === '/api/public/tournament') return reply({ name: 'Rally Open', date: '2026-12-29', venue: 'Bratislava', divisions: [{ id: 'd1', name: 'Deti', stage: state.publicStage }] });
    if (url.pathname === '/api/admin/players/duplicates') return reply({ pairs: [] });
    if (url.pathname === '/api/admin/divisions') return state.categoriesFail ? reply({ code: 'INTERNAL_ERROR' }, 500) : reply([category('started')]);
    if (url.pathname === '/api/admin/divisions/d1/groups') return reply(GROUPS);
    if (url.pathname === '/api/admin/divisions/move-players') {
      const body = JSON.parse(String(init?.body)) as { playerIds: string[]; targetDivisionId: string; targetGroupId?: string };
      moves.push(body);
      if (body.targetGroupId === undefined) {
        state.publicStage = 'started';
        return reply({ code: 'VALIDATION_ERROR', field: 'targetGroupId' }, 400);
      }
      for (const p of db) if (body.playerIds.includes(p.id)) Object.assign(p, { divisionId: body.targetDivisionId, inGroup: true });
      return reply({ movedCount: body.playerIds.length });
    }
    const q = url.searchParams.get('q')?.toLowerCase();
    return reply({ players: db.filter((p) => !q || p.name.toLowerCase().includes(q)) });
  }));
  return { moves, state };
}

const renderScreen = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PlayersScreen />
    </QueryClientProvider>,
  );

const filter = () => screen.getByRole('combobox', { name: 'Filtrovať podľa zaradenia' });
const choose = (value: string) => fireEvent.change(filter(), { target: { value } });
const names = () => screen.getAllByRole('row').slice(1).map((row) => row.querySelector('strong')!.textContent);
const bar = () => screen.getByRole('region', { name: 'Hromadný presun hráčov' });
const target = () => fireEvent.change(within(bar()).getByRole('combobox', { name: 'Presunúť vybraných hráčov do' }), { target: { value: 'd1' } });
const submit = () => within(bar()).getByRole('button', { name: 'Presunúť vybraných' });

describe('ADM-003 AC8 and DIV-014 (#1527): finding and placing a player by hand', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('ADM-003 AC8: each choice shows its number of players and only them, together with the search', async () => {
    fakeServer();
    renderScreen();
    await waitFor(() => expect(within(filter()).getAllByRole('option').map((o) => o.textContent)).toEqual(['Zaradení aj nezaradení', 'Bez kategórie (1)', 'Bez skupiny (1)']));
    choose('noDivision');
    expect(names()).toEqual(['Boris Kučera']);
    choose('noGroup');
    expect(names()).toEqual(['Cyril Varga']);
    fireEvent.change(screen.getByLabelText('Hľadať hráča podľa mena'), { target: { value: 'Boris' } });
    await screen.findByText('Nenašli sa žiadni hráči');
    // The numbers are of the whole tournament, whatever the search shows.
    expect(within(filter()).getByRole('option', { name: 'Bez skupiny (1)' })).toBeInTheDocument();
  });

  it('ADM-003 AC8: when the categories cannot be read the filter says so instead of an empty list', async () => {
    const { state } = fakeServer({ categoriesFail: true });
    renderScreen();
    await screen.findByText('Boris Kučera');
    choose('noDivision');
    const alert = (await screen.findByText('Nepodarilo sa zistiť, kto nemá kategóriu alebo skupinu.')).closest('[role=alert]') as HTMLElement;
    state.categoriesFail = false;
    fireEvent.click(within(alert).getByRole('button'));
    await waitFor(() => expect(names()).toEqual(['Boris Kučera']));
  });

  it('DIV-014 AC2, AC3: a started category needs a group; the player is moved into it and leaves the filter', async () => {
    const { moves } = fakeServer();
    renderScreen();
    await screen.findByRole('option', { name: 'Bez kategórie (1)' });
    choose('noDivision');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Vybrať hráča Boris Kučera' }));
    target();
    const group = await within(bar()).findByRole('combobox', { name: 'Cieľová skupina' });
    await within(group).findByRole('option', { name: 'Skupina B' });
    expect(submit()).toBeDisabled();
    fireEvent.change(group, { target: { value: 'g2' } });
    fireEvent.click(submit());
    await screen.findByText(/Presunutý 1 hráč do kategórie Deti\./);
    expect(moves).toEqual([{ playerIds: ['p2'], targetDivisionId: 'd1', targetGroupId: 'g2' }]);
    await screen.findByRole('option', { name: 'Bez kategórie (0)' });
  });

  it('DIV-014 AC3: a category that started meanwhile refuses the move, and the bar then asks for the group', async () => {
    const { moves } = fakeServer({ publicStage: 'pool' });
    renderScreen();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Vybrať hráča Boris Kučera' }));
    target();
    await waitFor(() => expect(submit()).toBeEnabled());
    fireEvent.click(submit());
    expect(await within(bar()).findByRole('alert')).toHaveTextContent('Kategória už začala a treba vybrať skupinu');
    const group = await within(bar()).findByRole('combobox', { name: 'Cieľová skupina' });
    fireEvent.change(group, { target: { value: 'g1' } });
    fireEvent.click(submit());
    await waitFor(() => expect(moves).toHaveLength(2));
    expect(moves[1]).toEqual({ playerIds: ['p2'], targetDivisionId: 'd1', targetGroupId: 'g1' });
  });
});
