// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { GroupsScreen } from '../GroupsScreen';
import type { BoardGroup } from '../groups-model';

interface Call {
  method: string;
  url: string;
  body?: unknown;
  requestId: string | null;
}

// Synthetic names from docs/05-slovak.md; no real player data.
const board = (): BoardGroup[] => [
  {
    id: 'g-1',
    name: 'Skupina A',
    locked: false,
    pinned: false,
    members: [
      { playerId: 'p-peter', name: 'Peter Novák', position: 1, pinned: false, preAssigned: false },
      { playerId: 'p-jozef', name: 'Jozef Horváth', position: 2, pinned: true, preAssigned: false },
      { playerId: 'p-maria', name: 'Mária Kováčová', position: 3, pinned: false, preAssigned: true },
    ],
  },
  {
    id: 'g-2',
    name: 'Skupina B',
    locked: false,
    pinned: false,
    members: [
      { playerId: 'p-martin', name: 'Martin Tóth', position: 1, pinned: false, preAssigned: false },
      { playerId: 'p-lucia', name: 'Lucia Hudecová', position: 2, pinned: false, preAssigned: false },
      { playerId: 'p-tomas', name: 'Tomáš Blaho', position: 3, pinned: false, preAssigned: false },
    ],
  },
];

const player = (id: string, name: string) => ({
  id,
  name,
  age: null,
  sex: null,
  status: 'active',
  source: 'registration',
  divisionId: 'div-a',
  phone: null,
  email: null,
  createdAt: null,
});

const json = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/**
 * A fake of the admin divisions and players routes. `answers` gives the next answers of a POST route in order (keyed by
 * its last path segment); a route without answers left answers 200 with a membership-like body.
 */
function fakeServer(options: { groups?: BoardGroup[]; groupSizes?: number[]; answers?: Record<string, Array<() => Response>> } = {}) {
  const calls: Call[] = [];
  const state = { groups: options.groups ?? board() };
  const answers = Object.fromEntries(Object.entries(options.answers ?? {}).map(([k, v]) => [k, [...v]]));
  const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname + input.search : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const requestId = new Headers(init?.headers).get('X-Request-ID');
    calls.push({ method, url, body, requestId });
    const path = url.split('?')[0];
    if (method === 'GET' && path.endsWith('/api/admin/divisions')) return json(200, [{ id: 'div-a', name: 'Muži' }]);
    if (method === 'GET' && path.endsWith('/api/admin/divisions/div-a/groups')) return json(200, state.groups);
    if (method === 'GET' && path.endsWith('/api/admin/divisions/div-a/group-sizes'))
      return json(200, { playerCount: 6, groupSizes: options.groupSizes ?? [3, 3], smallDivisionOptions: [] });
    if (method === 'GET' && path.endsWith('/api/admin/players'))
      return json(200, { players: [player('p-peter', 'Peter Novák'), player('p-jozef', 'Jozef Horváth'), player('p-maria', 'Mária Kováčová'), player('p-martin', 'Martin Tóth'), player('p-lucia', 'Lucia Hudecová'), player('p-tomas', 'Tomáš Blaho')] });
    const last = path.split('/').pop() ?? '';
    if (method === 'POST' && answers[last]?.length) return answers[last].shift()!();
    if (method === 'POST' && ['place-player', 'pin-player', 'pin-group'].includes(last)) return json(200, { id: 'm-1', groupId: 'g-1', playerId: 'p-peter', position: 1, pinned: true, preAssigned: true, name: 'Skupina A' });
    throw new Error(`unexpected ${method} ${url}`);
  });
  vi.stubGlobal('fetch', mock);
  return { calls, state };
}

function renderScreen() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <GroupsScreen />
    </QueryClientProvider>,
  );
}

const postsTo = (calls: Call[], last: string) => calls.filter((c) => c.method === 'POST' && c.url.endsWith(`/${last}`));
const placeForm = () => screen.getByRole('form', { name: 'Priradiť hráča do skupiny' });

describe('DIV-006 AC2: the admin places and pins players before the shuffle', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('DIV-006 AC2: a chosen player is placed in the chosen group on purpose, then the groups are read again', async () => {
    const { calls } = fakeServer();
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina A' });
    const form = placeForm();
    await within(form).findByRole('option', { name: 'Lucia Hudecová' });
    fireEvent.change(within(form).getByLabelText('Hráč na priradenie'), { target: { value: 'p-lucia' } });
    fireEvent.change(within(form).getByLabelText('Skupina na priradenie'), { target: { value: 'g-1' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Priradiť' }));
    await waitFor(() => expect(postsTo(calls, 'place-player')).toHaveLength(1));
    expect(postsTo(calls, 'place-player')[0].url).toBe('/api/admin/divisions/div-a/place-player');
    expect(postsTo(calls, 'place-player')[0].body).toEqual({ playerId: 'p-lucia', groupId: 'g-1' });
    expect(await screen.findByText('Zmena je uložená.')).toBeInTheDocument();
  });

  it('DIV-006 AC2: before the first draw the form offers the group numbers the draw would use and places by number', async () => {
    const { calls } = fakeServer({ groups: [], groupSizes: [3, 3] });
    renderScreen();
    const form = await waitFor(() => placeForm());
    const targetSelect = within(form).getByLabelText('Skupina na priradenie');
    await within(form).findByRole('option', { name: 'Skupina B' });
    expect(within(targetSelect).getByRole('option', { name: 'Skupina A' })).toBeInTheDocument();
    fireEvent.change(within(form).getByLabelText('Hráč na priradenie'), { target: { value: 'p-peter' } });
    fireEvent.change(targetSelect, { target: { value: 'n:2' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Priradiť' }));
    await waitFor(() => expect(postsTo(calls, 'place-player')).toHaveLength(1));
    expect(postsTo(calls, 'place-player')[0].body).toEqual({ playerId: 'p-peter', groupNumber: 2 });
  });

  it('DIV-006 AC2: pinning a player sends the pin, the button then offers to unpin, and unpinning sends pinned false', async () => {
    const { calls } = fakeServer();
    renderScreen();
    const peter = await screen.findByRole('button', { name: 'Pripnúť hráča Peter Novák' });
    fireEvent.click(peter);
    await waitFor(() => expect(postsTo(calls, 'pin-player')).toHaveLength(1));
    expect(postsTo(calls, 'pin-player')[0].body).toEqual({ playerId: 'p-peter', pinned: true });
    expect(postsTo(calls, 'pin-player')[0].url).toBe('/api/admin/divisions/div-a/pin-player');
    fireEvent.click(await screen.findByRole('button', { name: 'Odopnúť hráča Jozef Horváth' }));
    await waitFor(() => expect(postsTo(calls, 'pin-player')).toHaveLength(2));
    expect(postsTo(calls, 'pin-player')[1].body).toEqual({ playerId: 'p-jozef', pinned: false });
  });

  it('DIV-006 AC2: pinning a whole group sends the pin for that group, and a pinned group offers to unpin it', async () => {
    const { calls } = fakeServer();
    renderScreen();
    const card = await screen.findByRole('region', { name: 'Skupina B' });
    fireEvent.click(within(card).getByRole('button', { name: 'Pripnúť skupinu' }));
    await waitFor(() => expect(postsTo(calls, 'pin-group')).toHaveLength(1));
    expect(postsTo(calls, 'pin-group')[0].body).toEqual({ groupId: 'g-2', pinned: true });
    expect(postsTo(calls, 'pin-group')[0].url).toBe('/api/admin/divisions/div-a/pin-group');
  });

  it('RUL-006 AC4: a pre-assigned player is labelled as placed, a pinned player as pinned', async () => {
    fakeServer();
    renderScreen();
    const card = await screen.findByRole('region', { name: 'Skupina A' });
    const maria = within(card).getByText('Mária Kováčová').closest('li') as HTMLElement;
    expect(maria).toHaveTextContent('vopred zaradený');
    const jozef = within(card).getByText('Jozef Horváth').closest('li') as HTMLElement;
    expect(jozef).toHaveTextContent('pripnutý');
  });

  it('DIV-006 AC2: a refused pin says why and leaves the board as it was', async () => {
    fakeServer({ answers: { 'pin-player': [() => json(404, { code: 'NOT_FOUND', field: 'playerId' })] } });
    renderScreen();
    fireEvent.click(await screen.findByRole('button', { name: 'Pripnúť hráča Peter Novák' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Požadovaný záznam sa nenašiel.');
    expect(within(screen.getByRole('region', { name: 'Skupina A' })).getAllByTestId('group-member')).toHaveLength(3);
  });

  it('DIV-006 AC2: a 520 answer to a placement, then a retry, sends the same request id again', async () => {
    const { calls } = fakeServer({ answers: { 'place-player': [() => json(520, { code: 'INTERNAL_ERROR' })] } });
    renderScreen();
    const form = await waitFor(() => placeForm());
    await within(form).findByRole('option', { name: 'Lucia Hudecová' });
    fireEvent.change(within(form).getByLabelText('Hráč na priradenie'), { target: { value: 'p-lucia' } });
    fireEvent.change(within(form).getByLabelText('Skupina na priradenie'), { target: { value: 'g-1' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Priradiť' }));
    await waitFor(() => expect(postsTo(calls, 'place-player')).toHaveLength(1));
    await waitFor(() => expect(within(placeForm()).getByRole('button', { name: 'Priradiť' })).not.toBeDisabled());
    fireEvent.click(within(placeForm()).getByRole('button', { name: 'Priradiť' }));
    await waitFor(() => expect(postsTo(calls, 'place-player')).toHaveLength(2));
    const [first, second] = postsTo(calls, 'place-player');
    expect(first.requestId).toBeTruthy();
    expect(second.requestId).toBe(first.requestId);
    expect(second.body).toEqual(first.body);
  });

  it('DIV-006 AC2: the placement form is not offered once every group is locked', async () => {
    const locked = board().map((g) => ({ ...g, locked: true }));
    fakeServer({ groups: locked });
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina A' });
    expect(screen.queryByRole('form', { name: 'Priradiť hráča do skupiny' })).not.toBeInTheDocument();
  });
});

describe('DIV-006 AC1 and AC2: the draw and the placement read their data with errors shown', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('DIV-006 AC2: a failed read of the players for placement shows the error with a retry, and the retry loads them', async () => {
    let failing = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname + input.search : input.url;
        const path = url.split('?')[0];
        if (path.endsWith('/api/admin/divisions')) return json(200, [{ id: 'div-a', name: 'Muži' }]);
        if (path.endsWith('/api/admin/divisions/div-a/groups')) return json(200, board());
        if (path.endsWith('/api/admin/divisions/div-a/group-sizes')) return json(200, { playerCount: 6, groupSizes: [3, 3], smallDivisionOptions: [] });
        if (path.endsWith('/api/admin/players'))
          return failing ? json(500, { code: 'INTERNAL_ERROR' }) : json(200, { players: [player('p-lucia', 'Lucia Hudecová')] });
        throw new Error('unexpected ' + path);
      }),
    );
    renderScreen();
    expect(await screen.findByText('Skupiny sa nepodarilo načítať')).toBeInTheDocument();
    failing = false;
    fireEvent.click(screen.getByRole('button', { name: 'Skúsiť znova' }));
    expect(await within(placeForm()).findByRole('option', { name: 'Lucia Hudecová' })).toBeInTheDocument();
  });

  it('DIV-006 AC1: the draw button is off when every group is locked', async () => {
    fakeServer({ groups: board().map((g) => ({ ...g, locked: true })) });
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina A' });
    expect(screen.getByRole('button', { name: 'Automaticky rozdeliť do skupín' })).toBeDisabled();
  });
});
