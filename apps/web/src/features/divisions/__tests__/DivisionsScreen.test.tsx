// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import i18n from '@/lib/i18n';
import { DivisionsScreen } from '../DivisionsScreen';

// Synthetic data only (docs/05-slovak.md names); the fake server keeps state between the calls of one test.
interface FakeDivision { id: string; name: string; minAge: number; maxAge: number; sexRule: 'any' | 'male' | 'female'; stage: string }
interface FakePlayer { id: string; divisionId: string | null; status: string }
interface FakeState {
  divisions: FakeDivision[];
  players: FakePlayer[];
  calls: Array<{ method: string; path: string; body: unknown }>;
  listStatus?: number;
  mutationStatus?: number;
  mutationCode?: string;
}

const division = (id: string, name: string, extra: Partial<FakeDivision> = {}): FakeDivision => ({
  id,
  name,
  minAge: 0,
  maxAge: 120,
  sexRule: 'any',
  stage: 'pool',
  ...extra,
});

function setup(overrides: Partial<FakeState> = {}): FakeState {
  return {
    divisions: [
      division('d-zeny', 'Ženy', { minAge: 18, maxAge: 120, sexRule: 'female' }),
      division('d-deti', 'Deti', { minAge: 0, maxAge: 17 }),
      division('d-muzi', 'Muži 18–35', { minAge: 18, maxAge: 35, sexRule: 'male' }),
    ],
    players: [
      { id: '00000000-0000-4000-8000-000000000001', divisionId: 'd-deti', status: 'active' },
      { id: '00000000-0000-4000-8000-000000000002', divisionId: 'd-deti', status: 'active' },
      { id: '00000000-0000-4000-8000-000000000003', divisionId: 'd-deti', status: 'withdrawn' },
      { id: '00000000-0000-4000-8000-000000000004', divisionId: 'd-deti', status: 'active' },
      { id: '00000000-0000-4000-8000-000000000005', divisionId: 'd-zeny', status: 'active' },
      { id: '00000000-0000-4000-8000-000000000006', divisionId: 'd-zeny', status: 'active' },
      { id: '00000000-0000-4000-8000-000000000007', divisionId: 'd-muzi', status: 'active' },
    ],
    calls: [],
    ...overrides,
  };
}

const reply = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Answers the admin divisions endpoints like the server does for the calls this screen makes. */
function fakeServer(state: FakeState) {
  const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, 'http://localhost');
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const body: unknown = init?.body ? JSON.parse(String(init.body)) : undefined;
    state.calls.push({ method, path: url.pathname, body });

    if (method === 'GET' && url.pathname === '/api/admin/divisions') {
      if (state.listStatus) return reply(state.listStatus, { code: 'INTERNAL_ERROR' });
      return reply(200, state.divisions.map((d) => ({ ...d, bestOfOverrides: {} })));
    }
    if (method === 'GET' && url.pathname === '/api/admin/players') {
      return reply(200, { players: state.players.map((p) => ({ ...p, name: 'Test', age: null, sex: null, phone: null, email: null })) });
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
  return render(
    <QueryClientProvider client={client}>
      <DivisionsScreen />
    </QueryClientProvider>,
  );
}

const card = (name: string) => screen.findByRole('region', { name }).then((el) => el);
const mutations = (state: FakeState) => state.calls.filter((c) => c.method !== 'GET');

describe('DIV-003 AC1: the admin divisions screen', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sk');
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('DIV-003 AC1: lists the divisions in Slovak order with their age rule and player count, and flags the one with fewer than 3 players', async () => {
    const state = setup();
    fakeServer(state);
    renderScreen();

    const names = (await screen.findAllByRole('heading', { level: 3 })).map((h) => h.textContent);
    expect(names).toEqual(['Deti', 'Muži 18–35', 'Ženy']);

    const deti = await card('Deti');
    expect(within(deti).getByText('Vek 0–17 · Bez rozdielu')).toBeInTheDocument();
    // Three players are in Deti, one of them withdrawn: two active players and one withdrawn is 3 members; the withdrawn one is not counted.
    expect(within(deti).getByText('3')).toBeInTheDocument();
    expect(within(deti).queryByRole('status')).toBeNull();

    const muzi = await card('Muži 18–35');
    expect(within(muzi).getByRole('status')).toHaveTextContent('V kategórii je málo hráčov.');
  });

  it('DIV-003 AC1: creates a division with the entered age range and sex rule, and the list shows it', async () => {
    const state = setup({ mutationStatus: undefined });
    fakeServer(state);
    renderScreen();
    await screen.findByRole('heading', { name: 'Ženy' });

    fireEvent.change(screen.getByPlaceholderText('Vytvoriť vekovú kategóriu…'), { target: { value: 'Seniori' } });
    fireEvent.change(screen.getByLabelText('Najnižší vek'), { target: { value: '66' } });
    fireEvent.change(screen.getByLabelText('Najvyšší vek'), { target: { value: '120' } });
    fireEvent.change(screen.getByLabelText('Pohlavie'), { target: { value: 'male' } });
    fireEvent.click(screen.getByRole('button', { name: 'Vytvoriť kategóriu' }));

    await waitFor(() => expect(mutations(state)).toHaveLength(1));
    const sent = mutations(state)[0];
    expect(sent.path).toBe('/api/admin/divisions');
    expect(sent.body).toMatchObject({ name: 'Seniori', minAge: 66, maxAge: 120, sexRule: 'male' });
    expect((sent.body as { id: string }).id).toMatch(/^div-/);
    expect(await screen.findByRole('heading', { name: 'Seniori' })).toBeInTheDocument();
    expect(screen.getByText('Kategória bola vytvorená.')).toBeInTheDocument();
  });

  it('DIV-003 AC1: refuses a create with a reversed age range before any request is sent', async () => {
    const state = setup();
    fakeServer(state);
    renderScreen();
    await screen.findByRole('heading', { name: 'Ženy' });

    fireEvent.change(screen.getByPlaceholderText('Vytvoriť vekovú kategóriu…'), { target: { value: 'Chyba' } });
    fireEvent.change(screen.getByLabelText('Najnižší vek'), { target: { value: '40' } });
    fireEvent.change(screen.getByLabelText('Najvyšší vek'), { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Vytvoriť kategóriu' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Najnižší vek nesmie byť vyšší ako najvyšší.');
    expect(mutations(state)).toHaveLength(0);
  });

  it('DIV-003 AC1: renames a division through the API and Escape cancels without a request', async () => {
    const state = setup();
    fakeServer(state);
    renderScreen();
    const zeny = await card('Ženy');

    fireEvent.click(within(zeny).getByRole('button', { name: 'Premenovať' }));
    const input = within(zeny).getByRole('textbox', { name: 'Nový názov kategórie Ženy' });
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: 'Ženy 18+' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(within(zeny).queryByRole('textbox')).toBeNull();
    expect(mutations(state)).toHaveLength(0);

    fireEvent.click(within(zeny).getByRole('button', { name: 'Premenovať' }));
    fireEvent.change(within(zeny).getByRole('textbox', { name: 'Nový názov kategórie Ženy' }), { target: { value: 'Ženy 18+' } });
    fireEvent.click(within(zeny).getByRole('button', { name: 'Uložiť' }));
    await waitFor(() => expect(mutations(state)).toHaveLength(1));
    expect(mutations(state)[0]).toMatchObject({ method: 'PATCH', path: '/api/admin/divisions/d-zeny', body: { name: 'Ženy 18+' } });
    expect(await screen.findByRole('heading', { name: 'Ženy 18+' })).toBeInTheDocument();
  });

  it('DIV-003 AC1: splits a division evenly, moving the second half of its players to the new division', async () => {
    const state = setup();
    fakeServer(state);
    renderScreen();
    const deti = await card('Deti');

    fireEvent.click(within(deti).getByRole('button', { name: 'Rozdeliť' }));
    fireEvent.change(within(deti).getByRole('textbox', { name: 'Názov novej kategórie' }), { target: { value: 'Deti 2' } });
    fireEvent.click(within(deti).getByRole('button', { name: 'Rozdeliť rovnomerne' }));

    await waitFor(() => expect(mutations(state)).toHaveLength(1));
    const sent = mutations(state)[0];
    expect(sent.path).toBe('/api/admin/divisions/split');
    const body = sent.body as { sourceDivisionId: string; newDivision: { name: string; minAge: number; maxAge: number; sexRule: string }; playerIds: string[] };
    expect(body.sourceDivisionId).toBe('d-deti');
    expect(body.newDivision).toMatchObject({ name: 'Deti 2', minAge: 0, maxAge: 17, sexRule: 'any' });
    // Deti has 3 members (the withdrawn player is left out): the second half is the last 1 or 2; here ceil(3/2)=2 stay, 1 moves.
    expect(body.playerIds).toEqual(['00000000-0000-4000-8000-000000000004']);
    expect(await screen.findByRole('heading', { name: 'Deti 2' })).toBeInTheDocument();
  });

  it('DIV-003 AC1: merges a division into the chosen target and removes the source', async () => {
    const state = setup();
    fakeServer(state);
    renderScreen();
    const zeny = await card('Ženy');

    fireEvent.click(within(zeny).getByRole('button', { name: 'Zlúčiť' }));
    fireEvent.change(within(zeny).getByRole('combobox', { name: 'Zlúčiť do kategórie' }), { target: { value: 'd-muzi' } });
    fireEvent.click(within(zeny).getByRole('button', { name: 'Zlúčiť hráčov' }));

    await waitFor(() => expect(mutations(state)).toHaveLength(1));
    expect(mutations(state)[0]).toMatchObject({ path: '/api/admin/divisions/merge', body: { sourceDivisionIds: ['d-zeny'], targetDivisionId: 'd-muzi' } });
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Ženy' })).toBeNull());
    expect(await screen.findByRole('status')).toHaveTextContent('Kategórie boli zlúčené.');
  });

  it('DIV-003 AC1: a division whose groups are locked shows the locked state and no change actions', async () => {
    const state = setup({
      divisions: [
        division('d-zeny', 'Ženy', { minAge: 18, maxAge: 120, sexRule: 'female', stage: 'group_stage' }),
        division('d-deti', 'Deti', { maxAge: 17 }),
        division('d-muzi', 'Muži 18–35', { minAge: 18, maxAge: 35, sexRule: 'male' }),
      ],
    });
    fakeServer(state);
    renderScreen();
    const zeny = await card('Ženy');

    expect(within(zeny).getByText('Skupiny sú zamknuté. Kategóriu už nie je možné premenovať, rozdeliť ani zlúčiť.')).toBeInTheDocument();
    expect(within(zeny).queryByRole('button', { name: 'Premenovať' })).toBeNull();
    expect(within(zeny).queryByRole('button', { name: 'Rozdeliť' })).toBeNull();
    expect(within(zeny).queryByRole('button', { name: 'Zlúčiť' })).toBeNull();
    // The unlocked division still offers its actions, and merge targets exclude the locked one.
    const deti = await card('Deti');
    fireEvent.click(within(deti).getByRole('button', { name: 'Zlúčiť' }));
    const options = within(deti).getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(['Zlúčiť do…', 'Muži 18–35']);
  });

  it('DIV-003 AC1: a change the server refuses because the groups locked says so and reloads the list', async () => {
    const state = setup({ mutationStatus: 409, mutationCode: 'MATCH_LOCKED' });
    fakeServer(state);
    renderScreen();
    const deti = await card('Deti');

    fireEvent.click(within(deti).getByRole('button', { name: 'Premenovať' }));
    fireEvent.change(within(deti).getByRole('textbox', { name: 'Nový názov kategórie Deti' }), { target: { value: 'Mladší' } });
    fireEvent.click(within(deti).getByRole('button', { name: 'Uložiť' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Skupiny sa medzitým zamkli. Zoznam sa obnovil.');
    await waitFor(() => expect(state.calls.filter((c) => c.method === 'GET' && c.path === '/api/admin/divisions').length).toBeGreaterThan(1));
  });

  it('DIV-003 AC1: while the list loads it says so, and a failed load offers a retry', async () => {
    const state = setup({ listStatus: 500 });
    fakeServer(state);
    renderScreen();
    expect(screen.getByRole('status')).toHaveTextContent('Načítavajú sa kategórie…');

    expect(await screen.findByText('Kategórie sa nepodarilo načítať')).toBeInTheDocument();
    state.listStatus = undefined;
    fireEvent.click(screen.getByRole('button', { name: 'Obnoviť' }));
    expect(await screen.findByRole('heading', { name: 'Ženy' })).toBeInTheDocument();
  });

  it('DIV-003 AC1: an empty tournament shows the empty state', async () => {
    fakeServer(setup({ divisions: [], players: [] }));
    renderScreen();
    expect(await screen.findByText('Zatiaľ nie sú žiadne kategórie.')).toBeInTheDocument();
  });
});
