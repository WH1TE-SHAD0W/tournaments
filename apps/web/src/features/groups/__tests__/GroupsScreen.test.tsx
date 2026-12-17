// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { GroupsScreen } from '../GroupsScreen';
import type { BoardGroup } from '../groups-model';

interface Fake {
  groups: BoardGroup[];
  divisions: Array<{ id: string; name: string }>;
  calls: Array<{ method: string; url: string; body?: unknown }>;
  mutate?: (method: string, url: string, body: unknown) => Response | null;
}

const reply = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// Synthetic names from docs/05-slovak.md; no real player data.
const base = (): BoardGroup[] => [
  {
    id: 'g-1',
    name: 'Skupina 1',
    locked: false,
    pinned: false,
    members: [
      { playerId: 'p-peter', name: 'Peter Novák', position: 1, pinned: false, preAssigned: false },
      { playerId: 'p-jozef', name: 'Jozef Horváth', position: 2, pinned: true, preAssigned: false },
    ],
  },
  {
    id: 'g-2',
    name: 'Skupina 2',
    locked: false,
    pinned: false,
    members: [{ playerId: 'p-maria', name: 'Mária Kováčová', position: 1, pinned: false, preAssigned: false }],
  },
  {
    id: 'g-3',
    name: 'Skupina 3',
    locked: true,
    pinned: false,
    members: [{ playerId: 'p-martin', name: 'Martin Tóth', position: 1, pinned: false, preAssigned: false }],
  },
];

function fakeServer(fake: Fake) {
  const m = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    fake.calls.push({ method, url, body });
    if (method === 'GET' && url.endsWith('/api/admin/divisions')) return reply(200, fake.divisions);
    if (method === 'GET' && /\/api\/admin\/divisions\/[^/]+\/groups$/.test(url)) return reply(200, fake.groups);
    const custom = fake.mutate?.(method, url, body);
    if (custom) return custom;
    throw new Error(`unexpected ${method} ${url}`);
  });
  vi.stubGlobal('fetch', m);
  return m;
}

function renderScreen() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <GroupsScreen />
    </QueryClientProvider>,
  );
}

const card = (name: string) => screen.getByRole('region', { name });

describe('DIV-007 AC1: the admin groups board', () => {
  let fake: Fake;

  beforeEach(() => {
    fake = { groups: base(), divisions: [{ id: 'div-a', name: 'Muži' }], calls: [] };
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('DIV-007 AC1: shows every group of the chosen division with its members by position, and a locked group as locked', async () => {
    fakeServer(fake);
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina 1' });
    const g1 = card('Skupina 1');
    const names = within(g1).getAllByTestId('group-member').map((li) => li.textContent);
    expect(names[0]).toContain('Peter Novák');
    expect(names[1]).toContain('Jozef Horváth');
    expect(within(card('Skupina 3')).getByText('ZAMKNUTÁ')).toBeInTheDocument();
    // Members of a locked group cannot be dragged.
    const lockedMember = within(card('Skupina 3')).getByTestId('group-member');
    expect(lockedMember).toHaveAttribute('draggable', 'false');
  });

  it('DIV-007 AC1: a tap move sends the player and the target group to the server, then reads the groups again', async () => {
    fakeServer(fake);
    fake.mutate = (method, url) => {
      if (method === 'POST' && url === '/api/admin/divisions/move') {
        fake.groups = fake.groups.map((g) =>
          g.id === 'g-1' ? { ...g, members: g.members.filter((m) => m.playerId !== 'p-peter') } : g.id === 'g-2' ? { ...g, members: [...g.members, { playerId: 'p-peter', name: 'Peter Novák', position: 2, pinned: false, preAssigned: false }] } : g,
        );
        return reply(200, { success: true });
      }
      return null;
    };
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina 1' });
    const moveForm = screen.getByRole('form', { name: 'Presunúť hráča' });
    fireEvent.change(within(moveForm).getByLabelText('Hráč'), { target: { value: 'p-peter' } });
    fireEvent.change(within(moveForm).getByLabelText('Cieľová skupina'), { target: { value: 'g-2' } });
    fireEvent.click(within(moveForm).getByRole('button', { name: 'Presunúť' }));
    await waitFor(() => expect(fake.calls.some((c) => c.method === 'POST' && c.url === '/api/admin/divisions/move')).toBe(true));
    expect(fake.calls.find((c) => c.url === '/api/admin/divisions/move')?.body).toEqual({ playerId: 'p-peter', targetGroupId: 'g-2' });
    await waitFor(() => expect(within(card('Skupina 2')).getAllByTestId('group-member')).toHaveLength(2));
    expect(screen.getByRole('status')).toHaveTextContent('Zmena je uložená.');
  });

  it('DIV-007 AC1: a tap swap sends both players to the server', async () => {
    fakeServer(fake);
    fake.mutate = (method, url) => (method === 'POST' && url === '/api/admin/divisions/swap' ? reply(200, { success: true }) : null);
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina 1' });
    const swapForm = screen.getByRole('form', { name: 'Vymeniť dvoch hráčov' });
    const swapButton = within(swapForm).getByRole('button', { name: 'Vymeniť' });
    expect(swapButton).toBeDisabled();
    fireEvent.change(within(swapForm).getByLabelText('Prvý hráč'), { target: { value: 'p-peter' } });
    // Same group: still refused by the board.
    fireEvent.change(within(swapForm).getByLabelText('Druhý hráč'), { target: { value: 'p-jozef' } });
    expect(swapButton).toBeDisabled();
    fireEvent.change(within(swapForm).getByLabelText('Druhý hráč'), { target: { value: 'p-maria' } });
    expect(swapButton).toBeEnabled();
    fireEvent.click(swapButton);
    await waitFor(() => expect(fake.calls.find((c) => c.url === '/api/admin/divisions/swap')?.body).toEqual({ player1Id: 'p-peter', player2Id: 'p-maria' }));
  });

  it('DIV-007 AC1: a player dropped on another group card moves there; a player dropped on another player swaps', async () => {
    fakeServer(fake);
    fake.mutate = () => reply(200, { success: true });
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina 1' });
    const dataTransfer = (value = '') => ({ data: value, effectAllowed: '', setData(_t: string, v: string) { this.data = v; }, getData() { return this.data; } });

    const peter = within(card('Skupina 1')).getAllByTestId('group-member')[0];
    const dt = dataTransfer();
    fireEvent.dragStart(peter, { dataTransfer: dt });
    fireEvent.drop(card('Skupina 2'), { dataTransfer: dt });
    await waitFor(() => expect(fake.calls.find((c) => c.url === '/api/admin/divisions/move')?.body).toEqual({ playerId: 'p-peter', targetGroupId: 'g-2' }));

    const dt2 = dataTransfer();
    fireEvent.dragStart(peter, { dataTransfer: dt2 });
    fireEvent.drop(within(card('Skupina 2')).getByTestId('group-member'), { dataTransfer: dt2 });
    await waitFor(() => expect(fake.calls.find((c) => c.url === '/api/admin/divisions/swap')?.body).toEqual({ player1Id: 'p-peter', player2Id: 'p-maria' }));
  });

  it('DIV-007 AC1: a 409 from the server shows the stale state and reads the groups again', async () => {
    fakeServer(fake);
    fake.mutate = (method, url) => (method === 'POST' && url === '/api/admin/divisions/swap' ? reply(409, { code: 'MATCH_LOCKED' }) : null);
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina 1' });
    const swapForm = screen.getByRole('form', { name: 'Vymeniť dvoch hráčov' });
    fireEvent.change(within(swapForm).getByLabelText('Prvý hráč'), { target: { value: 'p-peter' } });
    fireEvent.change(within(swapForm).getByLabelText('Druhý hráč'), { target: { value: 'p-maria' } });
    fireEvent.click(within(swapForm).getByRole('button', { name: 'Vymeniť' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Skupiny sa medzitým zmenili. Zobrazujeme aktuálny stav.');
    expect(alert).toHaveTextContent('Zápas je uzamknutý a nedá sa upravovať.');
    await waitFor(() => expect(fake.calls.filter((c) => c.method === 'GET' && c.url.endsWith('/groups')).length).toBeGreaterThanOrEqual(2));
  });

  it('DIV-007 AC1: an uneven result from the server is shown as a plain notice, not dropped', async () => {
    fakeServer(fake);
    fake.mutate = (method, url) => (method === 'POST' && url === '/api/admin/divisions/move' ? reply(200, { success: true, unevenWarning: 'UNEVEN_GROUP_SIZES' }) : null);
    renderScreen();
    await screen.findByRole('region', { name: 'Skupina 1' });
    const moveForm = screen.getByRole('form', { name: 'Presunúť hráča' });
    fireEvent.change(within(moveForm).getByLabelText('Hráč'), { target: { value: 'p-peter' } });
    fireEvent.change(within(moveForm).getByLabelText('Cieľová skupina'), { target: { value: 'g-2' } });
    fireEvent.click(within(moveForm).getByRole('button', { name: 'Presunúť' }));
    expect(await screen.findByText('Skupiny majú rozdielny počet hráčov. Zmena je uložená.')).toBeInTheDocument();
  });

  it('DIV-007 AC1: a division without groups shows the empty state, and a failed groups read shows the error with a retry', async () => {
    fake.groups = [];
    fakeServer(fake);
    const { unmount } = renderScreen();
    expect(await screen.findByText('Kategória zatiaľ nemá skupiny')).toBeInTheDocument();
    unmount();

    fake.mutate = () => null;
    const m = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
      if (url.endsWith('/api/admin/divisions')) return reply(200, fake.divisions);
      return reply(500, { code: 'INTERNAL_ERROR' });
    });
    vi.stubGlobal('fetch', m);
    renderScreen();
    expect(await screen.findByText('Skupiny sa nepodarilo načítať')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Skúsiť znova' })).toBeEnabled();
  });
});
