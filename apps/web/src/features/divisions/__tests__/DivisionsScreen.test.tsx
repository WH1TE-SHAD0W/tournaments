// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import i18n from '@/lib/i18n';
import { DivisionsScreen } from '../DivisionsScreen';
import { playersKey } from '../../players/players-api';
import { adminKey } from '../../admin/admin-api';

// Synthetic data only: division names from the admin prototype, player ids made up for this test.
interface FakeDivision { id: string; name: string; minAge: number; maxAge: number; sexRule: 'any' | 'male' | 'female'; stage: string; phase?: number }
interface FakePlayer { id: string; divisionId: string | null; status: string; age?: number | null; sex?: string | null; phase?: number; arrivedAt?: string | null }
interface FakeState {
  divisions: FakeDivision[];
  players: FakePlayer[];
  calls: Array<{ method: string; path: string; body: unknown }>;
  listStatus?: number;
  playersStatus?: number;
  mutationStatus?: number;
  mutationCode?: string;
  dropNextPost?: boolean;
  /** When set, the divisions list answers only after this resolves (a slow reload). */
  holdDivisions?: Promise<unknown>;
  /** When set, the players list answers only after this resolves (a slow players reload). */
  holdPlayers?: Promise<unknown>;
  /** The request ids of the next-phase requests (DIV-012 item 3). */
  phaseRequestIds?: string[];
}

const division = (id: string, name: string, extra: Partial<FakeDivision> = {}): FakeDivision => ({ id, name, minAge: 0, maxAge: 120, sexRule: 'any', stage: 'pool', ...extra });
const pid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

function setup(overrides: Partial<FakeState> = {}): FakeState {
  return {
    divisions: [
      division('d-zeny', 'Ženy', { minAge: 18, maxAge: 120, sexRule: 'female' }),
      division('d-deti', 'Deti', { minAge: 0, maxAge: 17 }),
      division('d-muzi', 'Muži 18–35', { minAge: 18, maxAge: 35, sexRule: 'male' }),
    ],
    // Deti: three active players and one withdrawn (not counted). Ženy: two active. Muži 18–35: one active.
    players: [
      { id: pid(1), divisionId: 'd-deti', status: 'active' },
      { id: pid(2), divisionId: 'd-deti', status: 'active' },
      { id: pid(3), divisionId: 'd-deti', status: 'withdrawn' },
      { id: pid(4), divisionId: 'd-deti', status: 'active' },
      { id: pid(5), divisionId: 'd-zeny', status: 'active' },
      { id: pid(6), divisionId: 'd-zeny', status: 'active' },
      { id: pid(7), divisionId: 'd-muzi', status: 'active' },
    ],
    calls: [],
    ...overrides,
  };
}

const reply = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Answers the admin divisions and players endpoints from `state`, the way the server does for the calls this screen makes. */
function fakeServer(state: FakeState) {
  const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, 'http://localhost');
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const body: unknown = init?.body ? JSON.parse(String(init.body)) : undefined;
    state.calls.push({ method, path: url.pathname, body });

    if (method === 'GET' && url.pathname === '/api/admin/divisions') {
      if (state.holdDivisions) await state.holdDivisions;
      if (state.listStatus) return reply(state.listStatus, { code: 'INTERNAL_ERROR' });
      return reply(200, state.divisions.map((d) => ({ ...d, bestOfOverrides: {} })));
    }
    if (method === 'GET' && url.pathname === '/api/admin/players') {
      if (state.holdPlayers) await state.holdPlayers;
      if (state.playersStatus) return reply(state.playersStatus, { code: 'INTERNAL_ERROR' });
      return reply(200, { players: state.players.map((p) => ({ arrivedAt: '2026-12-29T07:30:00.000Z', ...p, name: 'Test', age: p.age ?? null, sex: p.sex ?? null, phase: p.phase ?? 1, divisionManual: false, phone: null, email: null })) });
    }
    // DIV-012 item 3: the next phase moves every active player not in a started division and every pool division.
    if (method === 'POST' && url.pathname === '/api/admin/divisions/next-phase') {
      state.phaseRequestIds = [...(state.phaseRequestIds ?? []), new Headers(init?.headers).get('X-Request-ID') ?? ''];
      const phase = Math.max(1, ...state.divisions.map((d) => d.phase ?? 1), ...state.players.map((p) => p.phase ?? 1)) + 1;
      const pool = new Set(state.divisions.filter((d) => d.stage === 'pool').map((d) => d.id));
      const moving = state.players.filter((p) => p.status === 'active' && (p.divisionId === null || pool.has(p.divisionId)));
      if (moving.length === 0 && pool.size === 0) return reply(409, { code: 'CONFLICT', field: 'phase' });
      for (const p of moving) p.phase = phase;
      for (const d of state.divisions) if (pool.has(d.id)) d.phase = phase;
      let createdDivisionId: string | null = null;
      if (pool.size === 0) {
        createdDivisionId = `d-phase-${phase}`;
        state.divisions.push({ id: createdDivisionId, name: `Fáza ${phase}`, minAge: 0, maxAge: 18, sexRule: 'any', stage: 'pool', phase });
      }
      return reply(201, { phase, movedPlayerCount: moving.length, movedDivisionCount: pool.size, createdDivisionId });
    }

    if (method === 'POST' && url.pathname === '/api/admin/divisions' && state.dropNextPost) {
      state.dropNextPost = false;
      throw new TypeError('Failed to fetch');
    }
    if (state.mutationStatus) return reply(state.mutationStatus, { code: state.mutationCode ?? 'MATCH_LOCKED' });

    if (method === 'POST' && url.pathname === '/api/admin/divisions') {
      const b = body as FakeDivision;
      state.divisions.push({ ...b, stage: 'pool' });
      return reply(201, { ...b, stage: 'pool' });
    }
    if (method === 'PATCH' && url.pathname.startsWith('/api/admin/divisions/')) {
      const id = url.pathname.split('/').pop()!;
      const found = state.divisions.find((d) => d.id === id);
      if (found) Object.assign(found, body);
      return reply(200, found ?? {});
    }
    if (method === 'POST' && url.pathname === '/api/admin/divisions/split') {
      const b = body as { sourceDivisionId: string; newDivision: FakeDivision; playerIds: string[] };
      state.divisions.push({ ...b.newDivision, stage: 'pool' });
      state.players = state.players.map((p) => (b.playerIds.includes(p.id) ? { ...p, divisionId: b.newDivision.id } : p));
      return reply(201, b.newDivision);
    }
    if (method === 'POST' && url.pathname === '/api/admin/divisions/merge') {
      const b = body as { sourceDivisionIds: string[]; targetDivisionId: string };
      state.players = state.players.map((p) => (p.divisionId && b.sourceDivisionIds.includes(p.divisionId) ? { ...p, divisionId: b.targetDivisionId } : p));
      state.divisions = state.divisions.filter((d) => !b.sourceDivisionIds.includes(d.id));
      return reply(200, state.divisions.find((d) => d.id === b.targetDivisionId));
    }
    throw new Error(`unexpected ${method} ${url.pathname}`);
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}

function renderScreen() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <DivisionsScreen />
    </QueryClientProvider>,
  );
  return client;
}

const exactName = (wanted: string) => (accessible: string) => accessible === wanted;
const region = (name: string) => screen.findByRole('region', { name: exactName(name) });
const mutations = (state: FakeState) => state.calls.filter((c) => c.method !== 'GET');
/** The number on a stats tile (DIV-012 item 2). */
const statValue = (label: string) => {
  const tile = within(screen.getByTestId('phase-stats')).getByText(label).closest('article');
  return tile?.querySelector('strong')?.textContent ?? null;
};
const listReads = (state: FakeState) => state.calls.filter((c) => c.method === 'GET' && c.path === '/api/admin/divisions').length;

describe('DIV-003 AC1: the admin divisions screen', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('DIV-003 AC1: lists the divisions in Slovak order with their age rule and active player count, and flags those under 3', async () => {
    fakeServer(setup());
    renderScreen();

    const names = (await screen.findAllByRole('heading', { level: 3 })).map((h) => h.textContent);
    expect(names).toEqual(['Deti', 'Muži 18–35', 'Ženy']);
    const deti = await region('Deti');
    expect(within(deti).getByText(/^Vek 0–17 · Bez rozdielu( · \d+ %)?$/)).toBeInTheDocument();
    expect(within(deti).getByText('3')).toBeInTheDocument();
    expect(within(deti).queryByRole('status')).toBeNull();
    expect(within(await region('Muži 18–35')).getByRole('status')).toHaveTextContent('V kategórii je málo hráčov.');
  });

  it('DIV-003 AC1: the verb goes with the noun in the count: "presunie sa 1 hráč", "presunú sa 2 hráči", "presunie sa 5 hráčov"', () => {
    const move = (count: number) => i18n.t('screen.merge.movePlayers', { ns: 'divisions', count });
    const split = (count: number) => i18n.t('screen.split.moves', { ns: 'divisions', count });
    expect(move(1)).toBe('presunie sa 1 hráč');
    expect(move(2)).toBe('presunú sa 2 hráči');
    expect(move(5)).toBe('presunie sa 5 hráčov');
    expect(move(0)).toBe('presunie sa 0 hráčov');
    expect(split(1)).toBe('Presunie sa 1 hráč.');
    expect(split(2)).toBe('Presunú sa 2 hráči.');
    expect(split(5)).toBe('Presunie sa 5 hráčov.');
  });

  it('DIV-003 AC1: renames through the API; a duplicate name is refused; Escape cancels and returns the focus to the opener', async () => {
    const state = setup();
    fakeServer(state);
    renderScreen();
    const zeny = await region('Ženy');

    fireEvent.click(within(zeny).getByRole('button', { name: 'Premenovať' }));
    const input = within(zeny).getByRole('textbox', { name: 'Nový názov kategórie Ženy' });
    expect(input).toHaveFocus();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(within(zeny).queryByRole('textbox')).toBeNull();
    expect(within(zeny).getByRole('button', { name: 'Premenovať' })).toHaveFocus();
    expect(mutations(state)).toHaveLength(0);

    fireEvent.click(within(zeny).getByRole('button', { name: 'Premenovať' }));
    fireEvent.change(within(zeny).getByRole('textbox', { name: 'Nový názov kategórie Ženy' }), { target: { value: 'deti' } });
    fireEvent.click(within(zeny).getByRole('button', { name: 'Uložiť' }));
    expect(await within(zeny).findByRole('alert')).toHaveTextContent('Zadaj jedinečný názov kategórie.');
    expect(mutations(state)).toHaveLength(0);

    fireEvent.change(within(zeny).getByRole('textbox', { name: 'Nový názov kategórie Ženy' }), { target: { value: 'Ženy 18+' } });
    fireEvent.click(within(zeny).getByRole('button', { name: 'Uložiť' }));
    await waitFor(() => expect(mutations(state)).toHaveLength(1));
    expect(mutations(state)[0]).toMatchObject({ method: 'PATCH', path: '/api/admin/divisions/d-zeny', body: { name: 'Ženy 18+' } });
    expect(await screen.findByRole('heading', { name: exactName('Ženy 18+') })).toBeInTheDocument();
  });

  it('DIV-003 AC1: splits evenly: the second half by name moves, the age and sex rule are copied, and the focus returns to the split button', async () => {
    const state = setup();
    fakeServer(state);
    renderScreen();
    const deti = await region('Deti');

    fireEvent.click(within(deti).getByRole('button', { name: 'Rozdeliť' }));
    expect(within(deti).getByText(/Druhá polovica hráčov podľa mena prejde do novej kategórie a stratí miesta v skupinách/)).toBeInTheDocument();
    fireEvent.change(within(deti).getByRole('textbox', { name: 'Názov novej kategórie' }), { target: { value: 'Deti 2' } });
    fireEvent.click(within(deti).getByRole('button', { name: 'Rozdeliť rovnomerne' }));

    await waitFor(() => expect(mutations(state)).toHaveLength(1));
    const sent = mutations(state)[0];
    expect(sent.path).toBe('/api/admin/divisions/split');
    const body = sent.body as { sourceDivisionId: string; newDivision: { id: string; name: string; minAge: number; maxAge: number; sexRule: string }; playerIds: string[] };
    expect(body.sourceDivisionId).toBe('d-deti');
    expect(body.newDivision).toMatchObject({ name: 'Deti 2', minAge: 0, maxAge: 17, sexRule: 'any' });
    expect(body.playerIds).toEqual([pid(4)]);
    expect(await screen.findByRole('heading', { name: exactName('Deti 2') })).toBeInTheDocument();
    const detiAfter = await region('Deti');
    await waitFor(() => expect(within(detiAfter).getByRole('button', { name: 'Rozdeliť' })).toHaveFocus());
  });

  it('DIV-003 AC1: a split name equal to an existing division is refused before any request', async () => {
    const state = setup();
    fakeServer(state);
    renderScreen();
    const deti = await region('Deti');
    fireEvent.click(within(deti).getByRole('button', { name: 'Rozdeliť' }));
    fireEvent.change(within(deti).getByRole('textbox', { name: 'Názov novej kategórie' }), { target: { value: 'ženy' } });
    fireEvent.click(within(deti).getByRole('button', { name: 'Rozdeliť rovnomerne' }));
    expect(await within(deti).findByRole('alert')).toHaveTextContent('Zadaj jedinečný názov novej kategórie.');
    expect(mutations(state)).toHaveLength(0);
  });

  it('DIV-003 AC1: a merge is confirmed in a second step that names the source, the target and the players; a double tap sends nothing', async () => {
    const state = setup();
    fakeServer(state);
    renderScreen();
    const zeny = await region('Ženy');

    fireEvent.click(within(zeny).getByRole('button', { name: 'Zlúčiť' }));
    fireEvent.change(within(zeny).getByRole('combobox', { name: 'Zlúčiť do kategórie' }), { target: { value: 'd-muzi' } });
    const submit = within(zeny).getByRole('button', { name: 'Zlúčiť hráčov' });
    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(mutations(state)).toHaveLength(0);
    expect(zeny.textContent).toContain('Zlúčiť Ženy do Muži 18–35: presunú sa 2 hráči.');

    // The confirm button is not armed yet: a quick second tap on it sends nothing.
    const confirm = within(zeny).getByRole('button', { name: 'Potvrdiť zlúčenie' });
    expect(confirm).toBeDisabled();
    fireEvent.click(confirm);
    expect(mutations(state)).toHaveLength(0);

    await waitFor(() => expect(within(zeny).getByRole('button', { name: 'Potvrdiť zlúčenie' })).toBeEnabled());
    fireEvent.click(within(zeny).getByRole('button', { name: 'Potvrdiť zlúčenie' }));
    await waitFor(() => expect(mutations(state)).toHaveLength(1));
    expect(mutations(state)[0]).toMatchObject({ path: '/api/admin/divisions/merge', body: { sourceDivisionIds: ['d-zeny'], targetDivisionId: 'd-muzi' } });
    await waitFor(() => expect(screen.queryByRole('heading', { name: exactName('Ženy') })).toBeNull());
    expect(screen.getByText('Kategórie boli zlúčené.')).toBeInTheDocument();
    // The source is gone, so the focus goes to the list.
    await waitFor(() => expect(document.getElementById('divisions-list')).toHaveFocus());
  });

  it('DIV-003 AC1: a merge marks the players screen list (its own query key) as stale, so the player list refreshes', async () => {
    const state = setup();
    fakeServer(state);
    const client = renderScreen();
    // The key the players screen caches its list under (features/players/players-api.ts).
    const listKey = playersKey({});
    client.setQueryData(listKey, []);
    const zeny = await region('Ženy');
    fireEvent.click(within(zeny).getByRole('button', { name: 'Zlúčiť' }));
    fireEvent.change(within(zeny).getByRole('combobox', { name: 'Zlúčiť do kategórie' }), { target: { value: 'd-muzi' } });
    fireEvent.click(within(zeny).getByRole('button', { name: 'Zlúčiť hráčov' }));
    await waitFor(() => expect(within(zeny).getByRole('button', { name: 'Potvrdiť zlúčenie' })).toBeEnabled());
    fireEvent.click(within(zeny).getByRole('button', { name: 'Potvrdiť zlúčenie' }));
    await waitFor(() => expect(client.getQueryState(listKey)?.isInvalidated).toBe(true));
  });

  it('DIV-003 AC1: a merge marks the groups board cache (adminKey groups) as stale, so the board never shows an old division', async () => {
    const state = setup();
    fakeServer(state);
    const client = renderScreen();
    // The key the groups board caches each division's groups under (features/groups/GroupsScreen.tsx).
    const boardKey = adminKey('groups', 'd-zeny');
    client.setQueryData(boardKey, []);
    const zeny = await region('Ženy');
    fireEvent.click(within(zeny).getByRole('button', { name: 'Zlúčiť' }));
    fireEvent.change(within(zeny).getByRole('combobox', { name: 'Zlúčiť do kategórie' }), { target: { value: 'd-muzi' } });
    fireEvent.click(within(zeny).getByRole('button', { name: 'Zlúčiť hráčov' }));
    await waitFor(() => expect(within(zeny).getByRole('button', { name: 'Potvrdiť zlúčenie' })).toBeEnabled());
    fireEvent.click(within(zeny).getByRole('button', { name: 'Potvrdiť zlúčenie' }));
    await waitFor(() => expect(client.getQueryState(boardKey)?.isInvalidated).toBe(true));
  });

  it('DIV-003 AC1: a merge invalidates the admin players queries as well as the divisions', async () => {
    const state = setup();
    fakeServer(state);
    const client = renderScreen();
    const spy = vi.spyOn(client, 'invalidateQueries');
    const zeny = await region('Ženy');
    fireEvent.click(within(zeny).getByRole('button', { name: 'Zlúčiť' }));
    fireEvent.change(within(zeny).getByRole('combobox', { name: 'Zlúčiť do kategórie' }), { target: { value: 'd-muzi' } });
    fireEvent.click(within(zeny).getByRole('button', { name: 'Zlúčiť hráčov' }));
    await waitFor(() => expect(within(zeny).getByRole('button', { name: 'Potvrdiť zlúčenie' })).toBeEnabled());
    fireEvent.click(within(zeny).getByRole('button', { name: 'Potvrdiť zlúčenie' }));
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: ['admin', 'players'] }));
  });

  it('DIV-003 AC1: merge targets exclude a division with locked groups', async () => {
    const state = setup({
      divisions: [
        division('d-zeny', 'Ženy', { minAge: 18, maxAge: 120, sexRule: 'female', stage: 'group_stage' }),
        division('d-deti', 'Deti', { maxAge: 17 }),
        division('d-muzi', 'Muži 18–35', { minAge: 18, maxAge: 35, sexRule: 'male' }),
      ],
    });
    fakeServer(state);
    renderScreen();
    const zeny = await region('Ženy');
    expect(within(zeny).getByText('Skupiny sú zamknuté. Kategóriu už nie je možné premenovať, rozdeliť ani zlúčiť. V pravidlách možno zmeniť len play-off pri jednej skupine.')).toBeInTheDocument();
    // DIV-004 AC1 and DIV-005 item 5: the rules (for the one-group playoff alone) and the disabled next step.
    expect(within(zeny).getAllByRole('button').map((b) => b.textContent)).toEqual(['Upraviť pravidlá', 'Ďalší krok: play-off']);

    const deti = await region('Deti');
    fireEvent.click(within(deti).getByRole('button', { name: 'Zlúčiť' }));
    const options = within(deti).getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(['Zlúčiť do…', 'Muži 18–35']);
  });

  it('DIV-003 AC1: a started division says it has started and offers only the rename and the stage move; split and merge are not offered (#794)', async () => {
    fakeServer(setup({ divisions: [division('d-zeny', 'Ženy', { minAge: 18, maxAge: 120, sexRule: 'female', stage: 'started' })] }));
    renderScreen();
    const zeny = await region('Ženy');
    expect(within(zeny).getByText('Kategória už začala. Vek, pohlavie a formát zápasov sa už nedajú zmeniť a kategóriu nie je možné rozdeliť ani zlúčiť. Názov aj skupiny možno meniť, kým sa nezačnú zápasy v skupinách.')).toBeInTheDocument();
    expect(within(zeny).queryByText('Skupiny sú zamknuté.', { exact: false })).toBeNull();
    // DIV-004 AC1: the card offers the rename and the stage move; no split or merge. The rules open for the
    // one-group playoff alone (DIV-005 item 5).
    expect(within(zeny).getAllByRole('button').map((b) => b.textContent)).toEqual(['Premenovať', 'Upraviť pravidlá', 'Začať zápasy v skupinách']);
  });

  it('DIV-003 AC1: a started division renames through the API and the new name is shown (#794)', async () => {
    const state = setup({ divisions: [division('d-zeny', 'Ženy', { minAge: 18, maxAge: 120, sexRule: 'female', stage: 'started' })] });
    fakeServer(state);
    renderScreen();
    const zeny = await region('Ženy');

    fireEvent.click(within(zeny).getByRole('button', { name: 'Premenovať' }));
    fireEvent.change(within(zeny).getByRole('textbox', { name: 'Nový názov kategórie Ženy' }), { target: { value: 'Ženy 18+' } });
    fireEvent.click(within(zeny).getByRole('button', { name: 'Uložiť' }));

    await waitFor(() => expect(mutations(state)).toHaveLength(1));
    expect(mutations(state)[0]).toMatchObject({ method: 'PATCH', path: '/api/admin/divisions/d-zeny', body: { name: 'Ženy 18+' } });
    expect(await screen.findByRole('heading', { name: exactName('Ženy 18+') })).toBeInTheDocument();
  });

  it('DIV-003 AC1: a rename that fails keeps the typed name in the form (#794)', async () => {
    const state = setup({ divisions: [division('d-zeny', 'Ženy', { minAge: 18, maxAge: 120, sexRule: 'female', stage: 'started' })], mutationStatus: 520, mutationCode: 'INTERNAL' });
    fakeServer(state);
    renderScreen();
    const zeny = await region('Ženy');

    fireEvent.click(within(zeny).getByRole('button', { name: 'Premenovať' }));
    fireEvent.change(within(zeny).getByRole('textbox', { name: 'Nový názov kategórie Ženy' }), { target: { value: 'Ženy 18+' } });
    fireEvent.click(within(zeny).getByRole('button', { name: 'Uložiť' }));

    await waitFor(() => expect(mutations(state)).toHaveLength(1));
    expect(within(zeny).getByRole('textbox', { name: 'Nový názov kategórie Ženy' })).toHaveValue('Ženy 18+');
  });

  it('DIV-003 AC1: a MATCH_LOCKED answer shows the locked text and reloads the list', async () => {
    const state = setup({ mutationStatus: 409, mutationCode: 'MATCH_LOCKED' });
    fakeServer(state);
    renderScreen();
    const deti = await region('Deti');
    fireEvent.click(within(deti).getByRole('button', { name: 'Premenovať' }));
    fireEvent.change(within(deti).getByRole('textbox', { name: 'Nový názov kategórie Deti' }), { target: { value: 'Mladší' } });
    fireEvent.click(within(deti).getByRole('button', { name: 'Uložiť' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Kategória sa medzitým uzavrela: skupiny sú zamknuté alebo kategória už začala. Zoznam sa obnovil.');
    await waitFor(() => expect(listReads(state)).toBeGreaterThan(1));
  });

  it('DIV-003 AC1: a CONFLICT answer asks for another try and does not claim the groups are locked', async () => {
    const state = setup({ mutationStatus: 409, mutationCode: 'CONFLICT' });
    fakeServer(state);
    renderScreen();
    const deti = await region('Deti');
    fireEvent.click(within(deti).getByRole('button', { name: 'Premenovať' }));
    fireEvent.change(within(deti).getByRole('textbox', { name: 'Nový názov kategórie Deti' }), { target: { value: 'Mladší' } });
    fireEvent.click(within(deti).getByRole('button', { name: 'Uložiť' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Akciu sa nepodarilo dokončiť. Skúste to znova.');
    expect(screen.queryByText(/zamkli/)).toBeNull();
    // A lost answer may have created the division, so the list is reloaded as well.
    await waitFor(() => expect(listReads(state)).toBeGreaterThan(1));
  });

  it('DIV-003 AC1: the confirmation step takes the focus, and Escape on it closes the merge with the focus back on its button', async () => {
    const state = setup();
    fakeServer(state);
    renderScreen();
    const zeny = await region('Ženy');
    fireEvent.click(within(zeny).getByRole('button', { name: 'Zlúčiť' }));
    fireEvent.change(within(zeny).getByRole('combobox', { name: 'Zlúčiť do kategórie' }), { target: { value: 'd-muzi' } });
    fireEvent.click(within(zeny).getByRole('button', { name: 'Zlúčiť hráčov' }));

    const text = within(zeny).getByText(/Zlúčiť Ženy do Muži 18–35/);
    expect(text).toHaveFocus();
    fireEvent.keyDown(text, { key: 'Escape' });
    expect(within(zeny).queryByRole('button', { name: 'Potvrdiť zlúčenie' })).toBeNull();
    expect(within(zeny).getByRole('button', { name: 'Zlúčiť' })).toHaveFocus();
    expect(mutations(state)).toHaveLength(0);
  });

  it('DIV-003 AC1: when the chosen merge target disappears on a reload, the confirmation closes and no merge is sent', async () => {
    const state = setup();
    fakeServer(state);
    const client = renderScreen();
    const zeny = await region('Ženy');
    fireEvent.click(within(zeny).getByRole('button', { name: 'Zlúčiť' }));
    fireEvent.change(within(zeny).getByRole('combobox', { name: 'Zlúčiť do kategórie' }), { target: { value: 'd-muzi' } });
    fireEvent.click(within(zeny).getByRole('button', { name: 'Zlúčiť hráčov' }));
    expect(within(zeny).getByText(/Zlúčiť Ženy do Muži 18–35/)).toBeInTheDocument();

    state.divisions = state.divisions.filter((d) => d.id !== 'd-muzi');
    await client.invalidateQueries({ queryKey: ['admin', 'divisions'] });
    await waitFor(() => expect(within(zeny).queryByText(/Zlúčiť Ženy do/)).toBeNull());
    expect(within(zeny).getByRole('combobox', { name: 'Zlúčiť do kategórie' })).toHaveValue('');
    expect(within(zeny).queryByRole('button', { name: 'Potvrdiť zlúčenie' })).toBeNull();
    expect(mutations(state)).toHaveLength(0);
  });

  it('DIV-003 AC1: after a merge the focus goes to the list only once the reload has answered, not to the removed card', async () => {
    const state = setup();
    fakeServer(state);
    renderScreen();
    const zeny = await region('Ženy');
    fireEvent.click(within(zeny).getByRole('button', { name: 'Zlúčiť' }));
    fireEvent.change(within(zeny).getByRole('combobox', { name: 'Zlúčiť do kategórie' }), { target: { value: 'd-muzi' } });
    fireEvent.click(within(zeny).getByRole('button', { name: 'Zlúčiť hráčov' }));
    await waitFor(() => expect(within(zeny).getByRole('button', { name: 'Potvrdiť zlúčenie' })).toBeEnabled());

    let release: () => void = () => undefined;
    state.holdDivisions = new Promise<void>((resolve) => {
      release = resolve;
    });
    fireEvent.click(within(zeny).getByRole('button', { name: 'Potvrdiť zlúčenie' }));
    await waitFor(() => expect(mutations(state)).toHaveLength(1));
    expect(await screen.findByText('Kategórie boli zlúčené.')).toBeInTheDocument();
    // The list has not reloaded yet: the source card is still there and nothing has the focus.
    expect(document.getElementById('divisions-list')).not.toHaveFocus();
    expect(screen.getByRole('heading', { name: exactName('Ženy') })).toBeInTheDocument();

    release();
    await waitFor(() => expect(screen.queryByRole('heading', { name: exactName('Ženy') })).toBeNull());
    await waitFor(() => expect(document.getElementById('divisions-list')).toHaveFocus());
  });

  it('DIV-003 AC1: split and merge count the waitlisted players: 2 active and 3 waitlisted move 2 on a split and 5 on a merge', async () => {
    const waitlisted = (n: number, status: string) => ({ id: pid(n), divisionId: 'd-deti', status });
    const state = setup({ players: [waitlisted(1, 'active'), waitlisted(2, 'active'), waitlisted(3, 'waitlist'), waitlisted(4, 'waitlist'), waitlisted(5, 'waitlist')] });
    fakeServer(state);
    renderScreen();
    const deti = await region('Deti');
    expect(within(deti).getByText('2')).toBeInTheDocument();

    fireEvent.click(within(deti).getByRole('button', { name: 'Rozdeliť' }));
    expect(within(deti).getByText('Presunú sa 2 hráči.', { exact: false })).toBeInTheDocument();
    fireEvent.click(within(deti).getByRole('button', { name: 'Zrušiť' }));

    fireEvent.click(within(deti).getByRole('button', { name: 'Zlúčiť' }));
    fireEvent.change(within(deti).getByRole('combobox', { name: 'Zlúčiť do kategórie' }), { target: { value: 'd-zeny' } });
    fireEvent.click(within(deti).getByRole('button', { name: 'Zlúčiť hráčov' }));
    expect(within(deti).getByText(/Zlúčiť Deti do Ženy: presunie sa 5 hráčov vrátane čakajúcich a odhlásených\./)).toBeInTheDocument();
  });

  it('DIV-003 AC1: a new split division shows no count and no warning until the players reload has answered', async () => {
    const state = setup();
    fakeServer(state);
    renderScreen();
    const deti = await region('Deti');
    fireEvent.click(within(deti).getByRole('button', { name: 'Rozdeliť' }));
    fireEvent.change(within(deti).getByRole('textbox', { name: 'Názov novej kategórie' }), { target: { value: 'Deti 2' } });

    let release: () => void = () => undefined;
    state.holdPlayers = new Promise<void>((resolve) => {
      release = resolve;
    });
    fireEvent.click(within(deti).getByRole('button', { name: 'Rozdeliť rovnomerne' }));
    const fresh = await region('Deti 2');
    expect(within(fresh).getByText('Načítavajú sa hráči…')).toBeInTheDocument();
    expect(within(fresh).queryByRole('status')).toBeNull();
    expect(screen.queryByText(/hráčov V/)).toBeNull();

    release();
    await waitFor(() => expect(within(fresh).getByRole('status')).toHaveTextContent('V kategórii je málo hráčov.'));
    expect(within(fresh).getByText('1')).toBeInTheDocument();
  });

  it('DIV-003 AC1: if the players reload after a split fails, the new division says its count is unavailable and the stale notice shows', async () => {
    const state = setup();
    fakeServer(state);
    renderScreen();
    const deti = await region('Deti');
    fireEvent.click(within(deti).getByRole('button', { name: 'Rozdeliť' }));
    fireEvent.change(within(deti).getByRole('textbox', { name: 'Názov novej kategórie' }), { target: { value: 'Deti 2' } });
    state.playersStatus = 500;
    fireEvent.click(within(deti).getByRole('button', { name: 'Rozdeliť rovnomerne' }));

    const fresh = await region('Deti 2');
    await waitFor(() => expect(within(fresh).getByText('Počet hráčov nie je k dispozícii.')).toBeInTheDocument());
    expect(within(fresh).queryByText('V kategórii je málo hráčov.')).toBeNull();
    expect(screen.getByText('Počty hráčov nemusia byť aktuálne.')).toBeInTheDocument();
  });

  it('DIV-003 AC1: a 404 answer says the record is gone and reloads the list', async () => {
    const state = setup({ mutationStatus: 404, mutationCode: 'NOT_FOUND' });
    fakeServer(state);
    renderScreen();
    const deti = await region('Deti');
    fireEvent.click(within(deti).getByRole('button', { name: 'Premenovať' }));
    fireEvent.change(within(deti).getByRole('textbox', { name: 'Nový názov kategórie Deti' }), { target: { value: 'Mladší' } });
    fireEvent.click(within(deti).getByRole('button', { name: 'Uložiť' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Požadovaný záznam sa nenašiel.');
    await waitFor(() => expect(listReads(state)).toBeGreaterThan(1));
  });

  it('DIV-003 AC1: while the players load or fail, no count and no too-small warning is shown; the failure says so and can be retried', async () => {
    const state = setup({ playersStatus: 500 });
    fakeServer(state);
    renderScreen();
    const zeny = await region('Ženy');
    expect(within(zeny).getByText('Počet hráčov nie je k dispozícii.')).toBeInTheDocument();
    expect(within(zeny).queryByText('V kategórii je málo hráčov.')).toBeNull();
    expect(statValue('Registrovaní')).toBe('–');
    expect(screen.getByRole('alert')).toHaveTextContent('Hráčov sa nepodarilo načítať. Počty a upozornenia sa nezobrazia.');
    expect(within(zeny).getByRole('button', { name: 'Zlúčiť' })).toBeDisabled();
    state.playersStatus = undefined;
    fireEvent.click(screen.getByRole('button', { name: 'Obnoviť' }));
    await waitFor(() => expect(statValue('Registrovaní')).toBe('6'));
  });

  it('DIV-003 AC1: while the list loads it says so, and a failed load offers a retry', async () => {
    const state = setup({ listStatus: 500 });
    fakeServer(state);
    renderScreen();
    expect(screen.getByRole('status')).toHaveTextContent('Načítavajú sa kategórie…');
    expect(await screen.findByText('Kategórie sa nepodarilo načítať')).toBeInTheDocument();
    state.listStatus = undefined;
    fireEvent.click(screen.getByRole('button', { name: 'Obnoviť' }));
    expect(await screen.findByRole('heading', { name: exactName('Ženy') })).toBeInTheDocument();
  });

  it('DIV-003 AC1: an empty tournament shows the empty state', async () => {
    fakeServer(setup({ divisions: [], players: [] }));
    renderScreen();
    expect(await screen.findByText('Zatiaľ nie sú žiadne kategórie.')).toBeInTheDocument();
  });
});

describe('DIV-012 (#1317): the stats block, the next phase and the stacked phases', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  /** Phase 1: Deti 0–17 (pool) and Muži (started). Players: two kids who fit Deti (one stored nowhere), one man playing, one adult who fits nothing. */
  const phaseOne = (): FakeState =>
    setup({
      divisions: [division('d-deti', 'Deti', { minAge: 0, maxAge: 17 }), division('d-muzi', 'Muži', { minAge: 18, maxAge: 120, sexRule: 'male', stage: 'started' })],
      players: [
        { id: pid(1), divisionId: null, status: 'active', age: 10, sex: 'M' },
        { id: pid(2), divisionId: 'd-deti', status: 'active', age: 12, sex: 'F' },
        { id: pid(3), divisionId: 'd-muzi', status: 'active', age: 30, sex: 'M' },
        { id: pid(4), divisionId: null, status: 'active', age: 40, sex: 'F' },
        { id: pid(5), divisionId: null, status: 'withdrawn', age: 10, sex: 'M' },
      ],
    });

  it('DIV-003 AC1: there is no create form; the only way to create is the timeline ("+ Nová kategória")', async () => {
    fakeServer(setup());
    renderScreen();
    await region('Deti');
    expect(screen.queryByPlaceholderText('Vytvoriť vekovú kategóriu…')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Vytvoriť kategóriu' })).toBeNull();
    expect(screen.queryByText('Návrh rozdelenia')).toBeNull();
  });

  it('DIV-012 AC2: four tiles count the active players: Registrovaní 4, Priradení 2 (fit Deti, stored or not), Hrajú 1, Nepriradení 1', async () => {
    fakeServer(phaseOne());
    renderScreen();
    await region('Deti');
    await waitFor(() => expect(statValue('Registrovaní')).toBe('4'));
    expect(statValue('Priradení')).toBe('2');
    expect(statValue('Hrajú')).toBe('1');
    expect(statValue('Nepriradení')).toBe('1');
    // DIV-001 AC7: the card counts the unstored kid too.
    expect(within(await region('Deti')).getByText('2')).toBeInTheDocument();
  });

  it('DIV-012 AC2, DIV-001 AC7 (#1478): a player who is not present is Neprítomní and in no card count; the numbers add up', async () => {
    const state = phaseOne();
    state.players[1]!.arrivedAt = null; // stored in Deti
    state.players[3]!.arrivedAt = null; // fits nothing
    fakeServer(state);
    renderScreen();
    await region('Deti');
    await waitFor(() => expect(statValue('Registrovaní')).toBe('4'));
    expect(['Priradení', 'Hrajú', 'Nepriradení', 'Neprítomní'].map(statValue)).toEqual(['1', '1', '0', '2']);
    expect(within(await region('Deti')).getByText('1')).toBeInTheDocument();
  });

  it('DIV-012 AC3: "Vytvoriť ďalšiu fázu" confirms how many players and divisions move, then sends one request with a request id and shows Fáza 2', async () => {
    const state = phaseOne();
    fakeServer(state);
    renderScreen();
    await region('Deti');
    const button = await screen.findByRole('button', { name: 'Vytvoriť ďalšiu fázu' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Vytvoriť fázu 2?');
    expect(dialog).toHaveTextContent('Do novej fázy sa presunú 3 hráči, ktorí nie sú v spustenej kategórii.');
    expect(dialog).toHaveTextContent('Presunie sa 1 kategória, ktorá ešte nezačala, aj s hráčmi.');
    expect(mutations(state)).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Vytvoriť fázu' }));
    expect(await screen.findByText('Fáza 2 je vytvorená. Presunuté: 3 hráči, 1 kategória.')).toBeInTheDocument();
    expect(mutations(state)).toEqual([expect.objectContaining({ method: 'POST', path: '/api/admin/divisions/next-phase', body: {} })]);
    expect(state.phaseRequestIds?.[0]).toBeTruthy();
    const phase2 = await screen.findByTestId('division-phase-2');
    expect(within(phase2).getByRole('heading', { level: 2 })).toHaveTextContent('Fáza 2');
    expect(within(phase2).getByRole('heading', { level: 3, name: exactName('Deti') })).toBeInTheDocument();
    expect(within(screen.getByTestId('division-phase-1')).getByRole('heading', { level: 3, name: exactName('Muži') })).toBeInTheDocument();
  });

  it('DIV-012 AC3 (Default): a 409 on phase (another admin moved everything first) says nothing would move, reloads the lists and creates nothing', async () => {
    const state = phaseOne();
    fakeServer(state);
    renderScreen();
    await region('Deti');
    const button = await screen.findByRole('button', { name: 'Vytvoriť ďalšiu fázu' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    const dialog = await screen.findByRole('dialog');
    // Meanwhile every division started and every active player is in one: the server has nothing to move.
    for (const d of state.divisions) d.stage = 'started';
    const held = state.divisions[0]!.id;
    for (const p of state.players) p.divisionId = p.divisionId ?? held;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Vytvoriť fázu' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Do novej fázy by sa nepresunul žiadny hráč ani kategória.');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByTestId('division-phase-2')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Vytvoriť ďalšiu fázu' })).toBeDisabled());
  });

  it('DIV-012 AC3 (Default): the button is off when nothing would move (every player in a started division, no pool division)', async () => {
    fakeServer(
      setup({
        divisions: [division('d-muzi', 'Muži', { minAge: 18, maxAge: 120, sexRule: 'male', stage: 'started' })],
        players: [{ id: pid(1), divisionId: 'd-muzi', status: 'active', age: 30, sex: 'M' }],
      }),
    );
    renderScreen();
    await region('Muži');
    expect(await screen.findByRole('button', { name: 'Vytvoriť ďalšiu fázu' })).toBeDisabled();
    expect(screen.getByText('Do novej fázy by sa nepresunul žiadny hráč ani kategória.')).toBeInTheDocument();
  });

  it('DIV-012 AC4: the phases are stacked, Fáza 1 first, and each counts only its own players', async () => {
    fakeServer(
      setup({
        divisions: [
          division('d-deti-1', 'Deti A', { minAge: 0, maxAge: 17, stage: 'started', phase: 1 }),
          division('d-deti-2', 'Deti B', { minAge: 0, maxAge: 17, phase: 2 }),
        ],
        players: [
          { id: pid(1), divisionId: 'd-deti-1', status: 'active', age: 10, sex: 'M', phase: 1 },
          { id: pid(2), divisionId: null, status: 'active', age: 11, sex: 'F', phase: 2 },
          { id: pid(3), divisionId: null, status: 'active', age: 12, sex: 'M', phase: 2 },
        ],
      }),
    );
    renderScreen();
    await region('Deti B');
    const phases = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(phases).toEqual(['Fáza 1', 'Fáza 2']);
    const one = screen.getByTestId('division-phase-1');
    const two = screen.getByTestId('division-phase-2');
    await waitFor(() => expect(within(two).getByRole('region', { name: exactName('Deti B') })).toHaveTextContent('2'));
    expect(within(one).getByRole('region', { name: exactName('Deti A') })).toHaveTextContent('1');
    expect(within(one).queryByRole('region', { name: exactName('Deti B') })).toBeNull();
    // Each phase has its own timeline.
    expect(within(one).getAllByTestId('age-timeline-track')).toHaveLength(1);
    expect(within(two).getAllByTestId('age-timeline-track')).toHaveLength(1);
  });

  it('DIV-012 AC4, DIV-003 AC1: a division created in a gap of a phase\'s timeline is sent with that phase', async () => {
    const state = setup({
      divisions: [division('d-deti-1', 'Deti A', { minAge: 0, maxAge: 120, stage: 'started', phase: 1 }), division('d-deti-2', 'Deti B', { minAge: 0, maxAge: 17, phase: 2 })],
      players: [{ id: pid(1), divisionId: null, status: 'active', age: 30, sex: 'M', phase: 2 }],
    });
    fakeServer(state);
    renderScreen();
    await region('Deti B');
    const two = screen.getByTestId('division-phase-2');
    const gap = await within(two).findByTestId('age-timeline-gap');
    await waitFor(() => expect(gap.tagName).toBe('BUTTON'));
    fireEvent.click(gap);
    await waitFor(() => expect(mutations(state)).toHaveLength(1));
    expect(mutations(state)[0]).toMatchObject({ method: 'POST', path: '/api/admin/divisions', body: { minAge: 18, maxAge: 100, sexRule: 'any', phase: 2 } });
  });
});
