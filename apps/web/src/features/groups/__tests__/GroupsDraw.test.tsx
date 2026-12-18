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
      { playerId: 'p-jozef', name: 'Jozef Horváth', position: 2, pinned: false, preAssigned: false },
      { playerId: 'p-maria', name: 'Mária Kováčová', position: 3, pinned: false, preAssigned: false },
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

const json = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/**
 * A fake of the admin divisions routes. `answers` gives the next answers of the draw route in order; once they run out
 * the draw answers 200 with the board. The board is read from `current`, which a successful draw replaces.
 */
function fakeServer(options: { current?: BoardGroup[]; drawAnswers?: Array<() => Response> } = {}) {
  const calls: Call[] = [];
  const state = { current: options.current ?? board() };
  const drawAnswers = [...(options.drawAnswers ?? [])];
  const mock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const requestId = new Headers(init?.headers).get('X-Request-ID');
    calls.push({ method, url, body, requestId });
    if (method === 'GET' && url.endsWith('/api/admin/divisions')) return json(200, [{ id: 'div-a', name: 'Muži' }]);
    if (method === 'GET' && url.endsWith('/api/admin/divisions/div-a/groups')) return json(200, state.current);
    if (method === 'POST' && url.endsWith('/api/admin/divisions/div-a/draw')) {
      const next = drawAnswers.shift();
      if (next) return next();
      return json(200, { groups: state.current.map(({ id, name, pinned, locked }) => ({ id, name, pinned, locked })), memberships: [] });
    }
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

const drawRequests = (calls: Call[]) => calls.filter((c) => c.method === 'POST' && c.url.endsWith('/draw'));
const drawButton = () => screen.getByRole('button', { name: 'Automaticky rozdeliť do skupín' });

describe('DIV-006 AC1: the admin runs and re-runs the random draw', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('DIV-006 AC1: the draw button runs the draw with no seed, then reads the groups of the division again', async () => {
    const { calls } = fakeServer();
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina A' });
    const reads = calls.filter((c) => c.method === 'GET' && c.url.endsWith('/groups')).length;
    fireEvent.click(drawButton());
    await waitFor(() => expect(drawRequests(calls)).toHaveLength(1));
    expect(drawRequests(calls)[0].body).toEqual({});
    await waitFor(() => expect(calls.filter((c) => c.method === 'GET' && c.url.endsWith('/groups')).length).toBeGreaterThan(reads));
    expect(await screen.findByText('Žreb je hotový. Skupiny sú rozdelené.')).toBeInTheDocument();
  });

  it('RUL-006 AC1: running the draw again sends another draw, each with its own request id', async () => {
    const { calls } = fakeServer();
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina A' });
    fireEvent.click(drawButton());
    await waitFor(() => expect(drawRequests(calls)).toHaveLength(1));
    await waitFor(() => expect(drawButton()).not.toBeDisabled());
    fireEvent.click(drawButton());
    await waitFor(() => expect(drawRequests(calls)).toHaveLength(2));
    const [first, second] = drawRequests(calls);
    expect(first.requestId).toBeTruthy();
    expect(second.requestId).toBeTruthy();
    expect(second.requestId).not.toBe(first.requestId);
  });

  it('DIV-006 AC1: a draw answer with the uneven-groups warning code shows the warning and keeps the board', async () => {
    const drawn = { groups: [], memberships: [], unevenWarning: 'UNEVEN_GROUP_SIZES' };
    fakeServer({ drawAnswers: [() => json(200, drawn)] });
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina A' });
    fireEvent.click(drawButton());
    expect(await screen.findByText('Žreb je hotový. Skupiny majú rozdielny počet hráčov alebo má niektorá menej ako 3 hráčov.')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Skupina A' })).toBeInTheDocument();
  });

  it('DIV-006 AC1: a refused draw (groups locked meanwhile) says so and the board stays on screen', async () => {
    fakeServer({ drawAnswers: [() => json(409, { code: 'MATCH_LOCKED' })] });
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina A' });
    fireEvent.click(drawButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('Skupina bola medzitým zamknutá. Zmena sa neuložila.');
    expect(within(screen.getByRole('region', { name: 'Skupina B' })).getAllByTestId('group-member')).toHaveLength(3);
  });

  it('DIV-006 AC1: a 520 answer to the draw, then a retry, sends the same request id again', async () => {
    const { calls } = fakeServer({ drawAnswers: [() => json(520, { code: 'INTERNAL_ERROR' })] });
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina A' });
    fireEvent.click(drawButton());
    await waitFor(() => expect(drawRequests(calls)).toHaveLength(1));
    await waitFor(() => expect(drawButton()).not.toBeDisabled());
    fireEvent.click(drawButton());
    await waitFor(() => expect(drawRequests(calls)).toHaveLength(2));
    const [first, second] = drawRequests(calls);
    expect(first.requestId).toBeTruthy();
    expect(second.requestId).toBe(first.requestId);
  });

  it('DIV-006 AC1: the draw button is not offered without a division to draw', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
        if (url.endsWith('/api/admin/divisions')) return json(200, []);
        throw new Error(`unexpected ${url}`);
      }),
    );
    renderScreen();
    expect(await screen.findByText('Zatiaľ nie sú žiadne kategórie')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Automaticky rozdeliť do skupín' })).toBeDisabled();
  });
});
