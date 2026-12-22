// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RpcError } from '@/lib/rpc';
import { liveKeys } from '@/lib/live';
import { PlayerPage, PLAYER_DOWN_POLL_MS, PLAYER_POLL_MS, PLAYER_UNPLACED_POLL_MS, PLAYER_VISIBLE_JITTER_MS } from '../PlayerPage';
import type { PlayerPageData, PlayerPageMatch } from '../player-model';

// jsdom has no IntersectionObserver, and without one the page treats the QR card as on screen and checks
// for a serving every 5 s (SPN-009 item 4). These tests count the other checks, so the card stays off screen.
class OffScreenObserver {
  observe() {}
  disconnect() {}
  unobserve() {}
}
vi.stubGlobal('IntersectionObserver', OffScreenObserver);

const mockPlayerGet = vi.fn();

// The socket never opens in jsdom: the connection is set by each test (connected unless a test says otherwise).
// A store read with useSyncExternalStore, like the real hook: a change re-renders the page, so the page's interval
// follows it at once and never waits for a render that some other timer may or may not bring.
const mockConnection = vi.hoisted(() => {
  type Connection = { connected: boolean; wanted: boolean; since: number };
  let value: Connection = { connected: true, wanted: true, since: 0 };
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: Connection) {
      value = next;
      listeners.forEach((listener) => listener());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
});
vi.mock('@/lib/live', async (importOriginal) => {
  const { useSyncExternalStore } = await import('react');
  return {
    ...(await importOriginal<typeof import('@/lib/live')>()),
    useLiveTables: () => undefined,
    // LIV-011: the player subscription is never confirmed here; the page keeps its own checks.
    useLivePlayer: () => false,
    useLiveConnection: () => useSyncExternalStore(mockConnection.subscribe, mockConnection.get),
  };
});

vi.mock('@/lib/api', () => ({
  api: { api: { player: { $get: (...args: unknown[]) => mockPlayerGet(...args) } } },
}));

// The keys come back with the values they were given, so a test reads what the page asked to say.
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => (options ? `${key}|${JSON.stringify(options)}` : key),
  }),
}));

const TOKEN = 'test-token-not-real-page-0001';
const ME = 'p-jakub';

function standing(position: number, playerId: string, name: string) {
  return { position, tied: false, playerId, name, played: 3, won: 2, lost: 1, points: 5, setsFor: 7, setsAgainst: 4, pointsFor: 90, pointsAgainst: 85, ineligible: false };
}

function match(over: Partial<PlayerPageMatch> & { id: string }): PlayerPageMatch {
  return {
    stage: 'group', round: 1, status: 'scheduled', called: false,
    opponent: { id: 'p-peter', name: 'Peter Novák' }, tableLabel: null, tableId: null, sets: [], setsWon: null, setsLost: null, winner: null,
    ...over,
  };
}

/** The server's answer for the synthetic player Jakub Kováč: group position 2, one won match, one called. */
function answer(over: Partial<PlayerPageData> = {}): PlayerPageData {
  return {
    player: { id: ME, name: 'Jakub Kováč', withdrawn: false },
    ineligible: false,
    latestServingAt: null,
    division: { id: 'd-m', name: 'Muži', stage: 'group_stage' },
    group: {
      id: 'g-a', name: 'Skupina A', position: 2, tied: false,
      standings: [standing(1, 'p-peter', 'Peter Novák'), standing(2, ME, 'Jakub Kováč'), standing(3, 'p-eva', 'Eva Hudáková')],
    },
    matches: [
      match({ id: 'm1', status: 'completed', winner: 'me', setsWon: 2, setsLost: 0, sets: [{ mine: 11, theirs: 5 }, { mine: 11, theirs: 7 }] }),
      match({ id: 'm2', status: 'scheduled', opponent: { id: 'p-eva', name: 'Eva Hudáková' }, round: 2, tableId: 't2' }),
    ],
    nextMatch: null,
    called: null,
    ...over,
  };
}

/** The answer as the typed client gives it: a response with a json() that reads the page. */
function reply(body: PlayerPageData) {
  return Promise.resolve({ status: 200, json: () => Promise.resolve(body) });
}

function renderPage(initial: PlayerPageData, opts: { client?: QueryClient; onGone?: () => void; updatedAt?: number } = {}) {
  const client = opts.client ?? new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 5_000 } } });
  const onGone = opts.onGone ?? vi.fn();
  render(
    <QueryClientProvider client={client}>
      <PlayerPage token={TOKEN} initialData={initial} initialUpdatedAt={opts.updatedAt ?? Date.now()} onGone={onGone} />
    </QueryClientProvider>,
  );
  return { client, onGone };
}

/** Lets the timers and the promises they start run, inside React's act. */
async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe('DSH-006 AC1: the player page shows the group position, the matches and the next match', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('DSH-006 AC1: the name, the division, the place in the group and the group table are on the page, with the own row marked', () => {
    renderPage(answer());
    expect(screen.getByRole('heading', { level: 1, name: 'Jakub Kováč' })).toBeTruthy();
    expect(screen.getByText('page.division|{"name":"Muži"}')).toBeTruthy();
    expect(screen.getByText('group.position|{"position":2}')).toBeTruthy();
    const table = screen.getByRole('table', { name: 'group.table' });
    const own = within(table).getByText('group.you').closest('[role="row"]');
    expect(own?.textContent).toContain('Jakub Kováč');
    expect(within(table).getAllByRole('row')).toHaveLength(4);
  });

  it('DSH-006 AC1: a player without a division sees the no-division text and no group table', () => {
    renderPage(answer({ division: null, group: null, matches: [] }));
    expect(screen.getByText('page.divisionNone')).toBeTruthy();
    expect(screen.getByText('group.none')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('DSH-006 AC1: a division whose group is not visible yet shows no position and no table', () => {
    renderPage(answer({ group: null }));
    expect(screen.getByText('group.hidden')).toBeTruthy();
    expect(screen.queryByText(/group\.position/)).toBeNull();
  });

  it('DSH-006 AC1: a group that has not started shows that the place is not known yet', () => {
    const body = answer();
    body.group!.position = null;
    renderPage(body);
    expect(screen.getByText('group.unknown')).toBeTruthy();
  });

  it('DSH-006 AC1: tied places say the place is shared', () => {
    const body = answer();
    body.group!.tied = true;
    renderPage(body);
    expect(screen.getByText('group.tied|{"position":2}')).toBeTruthy();
  });

  it('DSH-006 AC1: a completed division and a withdrawn player are said so', () => {
    renderPage(answer({ division: { id: 'd-m', name: 'Muži', stage: 'completed' }, player: { id: ME, name: 'Jakub Kováč', withdrawn: true } }));
    expect(screen.getByText('page.divisionCompleted')).toBeTruthy();
    expect(screen.getByText('page.withdrawn')).toBeTruthy();
  });

  it('DSH-006 AC1: the next match and its table are shown; with none left the page says so', () => {
    const { client } = renderPage(answer({ nextMatch: match({ id: 'm2', round: 2, tableLabel: '3', opponent: { id: 'p-eva', name: 'Eva Hudáková' } }) }));
    const next = screen.getByRole('region', { name: 'next.heading' });
    expect(within(next).getByText('matches.table|{"label":"3"}')).toBeTruthy();
    client.clear();
    cleanup();
    renderPage(answer({ nextMatch: null }));
    expect(screen.getByText('next.none')).toBeTruthy();
  });

  it('DSH-006 AC1: with no next match a player still in the event is told none is set yet; a finished division or a withdrawn player gets the final text', () => {
    const { client } = renderPage(answer({ nextMatch: null }));
    expect(screen.getByText('next.none')).toBeTruthy();
    expect(screen.queryByText('next.noneFinal')).toBeNull();
    client.clear();
    cleanup();
    renderPage(answer({ nextMatch: null, division: { id: 'd-m', name: 'Muži', stage: 'completed' } }));
    expect(screen.getByText('next.noneFinal')).toBeTruthy();
    cleanup();
    renderPage(answer({ nextMatch: null, player: { id: ME, name: 'Jakub Kováč', withdrawn: true } }));
    expect(screen.getByText('next.noneFinal')).toBeTruthy();
  });

  it('DSH-006 AC1: a match with a result shows it from the player\'s side, with the set scores, and with a table', () => {
    renderPage(answer({
      matches: [
        match({ id: 'a', status: 'completed', winner: 'me', setsWon: 2, setsLost: 0, sets: [{ mine: 11, theirs: 5 }, { mine: 11, theirs: 7 }] }),
        match({ id: 'b', status: 'completed', winner: 'opponent', setsWon: 1, setsLost: 3, sets: [{ mine: 9, theirs: 11 }, { mine: 11, theirs: 4 }] }),
        match({ id: 'c', status: 'walkover', winner: 'opponent', setsWon: 0, setsLost: 2 }),
        match({ id: 'd', status: 'retired', winner: 'me' }),
        match({ id: 'e', status: 'in_play', tableLabel: '2' }),
        match({ id: 'f', status: 'cancelled' }),
      ],
    }));
    expect(screen.getByText(/^result\.won\|\{"setsWon":2,"setsLost":0\} · matches\.scores\|\{"scores":"11:5, 11:7"\}$/)).toBeTruthy();
    expect(screen.getByText(/^result\.lost\|\{"setsWon":1,"setsLost":3\} · matches\.scores\|\{"scores":"9:11, 11:4"\}$/)).toBeTruthy();
    expect(screen.getByText('matches.table|{"label":"2"}')).toBeTruthy();
    expect(screen.getByText('result.walkoverAgainst')).toBeTruthy();
    expect(screen.getByText('result.retiredFor')).toBeTruthy();
    expect(screen.getByText('status.in_play')).toBeTruthy();
    expect(screen.getByText('status.cancelled')).toBeTruthy();
  });

  it('DSH-006 AC1: matches run in one clear order on the page: in play first, cancelled last', () => {
    renderPage(answer({
      matches: [
        match({ id: 'z-done', status: 'completed', winner: 'me', setsWon: 2, setsLost: 0 }),
        match({ id: 'y-cancel', status: 'cancelled' }),
        match({ id: 'x-sched', status: 'scheduled', round: 3 }),
        match({ id: 'w-play', status: 'in_play', tableLabel: '4' }),
      ],
    }));
    const list = screen.getByRole('region', { name: 'matches.heading' }).querySelector('ul')!;
    const statuses = within(list).getAllByRole('article').map((a) => a.querySelector('span.uppercase')?.textContent);
    expect(statuses).toEqual(['status.in_play', 'status.scheduled', 'status.completed', 'status.cancelled']);
  });

  it('DSH-006 AC1: the group name is printed as the server gives it, once', () => {
    renderPage(answer());
    expect(screen.getAllByText('Skupina A').length).toBeGreaterThan(0);
    expect(screen.queryByText(/Skupina Skupina/)).toBeNull();
  });

  it('DSH-006 AC1: two tied players with one name: only the own row is marked', () => {
    const body = answer();
    body.group = {
      id: 'g-a', name: 'Skupina A', position: 2, tied: true,
      standings: [
        standing(1, 'p-peter', 'Peter Novák'),
        standing(2, 'p-other', 'Jakub Kováč'),
        standing(2, ME, 'Jakub Kováč'),
      ],
    };
    body.matches = [...body.matches, match({ id: 'm3', round: 3, opponent: { id: 'p-other', name: 'Jakub Kováč' } })];
    renderPage(body);
    const table = screen.getByRole('table', { name: 'group.table' });
    expect(within(table).getAllByText('group.you')).toHaveLength(1);
    // rows: header, Peter, the namesake (an opponent, not marked), the player (marked)
    const rows = within(table).getAllByRole('row');
    expect(rows[2]?.textContent).not.toContain('group.you');
    expect(rows[3]?.textContent).toContain('group.you');
  });

  it('DSH-006 AC1: a playoff match shows no round number until the server names one', () => {
    renderPage(answer({ matches: [match({ id: 'po', stage: 'playoff', round: 2, opponent: { id: 'p-eva', name: 'Eva Hudáková' } })] }));
    expect(screen.queryByText('matches.round|{"round":2}')).toBeNull();
  });

  it('DSH-006 AC1: a playoff match with an unknown opponent says so instead of showing an empty place', () => {
    renderPage(answer({ matches: [match({ id: 'po', stage: 'playoff', round: 2, opponent: null })] }));
    expect(screen.getByText('matches.opponentNone')).toBeTruthy();
    expect(screen.getByText('matches.tableNone')).toBeTruthy();
  });

  it('DSH-006 AC1: a player with no matches is told so', () => {
    renderPage(answer({ matches: [] }));
    expect(screen.getByText('matches.none')).toBeTruthy();
  });
});

describe('DSH-006 AC2, TAB-005 AC2: the called banner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('TAB-005 AC2: while the match is called the banner shows the title, the table and the opponent, sticky, under the identity card', () => {
    renderPage(answer({ called: { matchId: 'm2', tableLabel: '4', opponent: { id: 'p-eva', name: 'Eva Hudáková' } } }));
    const banner = screen.getByRole('region', { name: 'called.title' });
    expect(banner.textContent).toContain('called.title');
    expect(banner.textContent).toContain('called.table|{"label":"4"}');
    expect(banner.textContent).toContain('called.opponent|{"name":"Eva Hudáková"}');
    expect(banner.className).toContain('sticky');
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading.compareDocumentPosition(banner) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(banner.compareDocumentPosition(screen.getByRole('region', { name: 'next.heading' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('TAB-005 AC2: a call without a table or an opponent shows the true text, never an empty place', () => {
    renderPage(answer({ called: { matchId: 'm2', tableLabel: null, opponent: null } }));
    const banner = screen.getByRole('region', { name: 'called.title' });
    expect(banner.textContent).toContain('called.tableNone');
    expect(banner.textContent).toContain('called.hintNoTable');
    expect(banner.textContent).toContain('called.opponentNone');
    expect(banner.textContent).not.toMatch(/Stôl\s*$/);
  });

  it('DSH-006 AC2: the banner comes with the 30 s refresh, without the socket, and goes when the match starts', async () => {
    renderPage(answer());
    expect(screen.queryByRole('region', { name: 'called.title' })).toBeNull();

    mockPlayerGet.mockImplementation(() => reply(answer({ called: { matchId: 'm2', tableLabel: '4', opponent: { id: 'p-eva', name: 'Eva Hudáková' } } })));
    await advance(PLAYER_POLL_MS);
    expect(await screen.findByRole('region', { name: 'called.title' })).toBeTruthy();

    mockPlayerGet.mockImplementation(() => reply(answer({ matches: [match({ id: 'm2', status: 'in_play', tableLabel: '4' })] })));
    await advance(PLAYER_POLL_MS);
    await waitFor(() => expect(screen.queryByRole('region', { name: 'called.title' })).toBeNull());
  });

  it('TAB-005 AC2: the call is announced once, not again on every refetch that finds the same call', async () => {
    const live = answer({ called: { matchId: 'm2', tableLabel: '4', opponent: { id: 'p-eva', name: 'Eva Hudáková' } } });
    mockPlayerGet.mockImplementation(() => reply(live));
    renderPage(answer());
    const region = document.querySelector<HTMLElement>('p.sr-only')!;
    // every text the announcement region shows, in order (a repeat of the same text is not a new announcement)
    const shown: string[] = [];
    const observer = new MutationObserver(() => {
      const text = region.textContent ?? '';
      if (shown[shown.length - 1] !== text) shown.push(text);
    });
    observer.observe(region, { childList: true, characterData: true, subtree: true });

    await advance(PLAYER_POLL_MS);
    await waitFor(() => expect(region.textContent).toContain('called.table'));
    await advance(PLAYER_POLL_MS);
    await advance(PLAYER_POLL_MS);
    expect(mockPlayerGet).toHaveBeenCalledTimes(3);
    observer.disconnect();
    // one announcement: the call's text, and nothing after it
    expect(shown.filter((t) => t !== '')).toEqual([region.textContent]);
    expect(region.textContent).toContain('called.table|');
  });
});

describe('DSH-006 AC2, TAB-005 AC2: the banner is never shown as current when it may be old', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('DSH-006 AC2: a failed refresh (offline) says inside the banner that the call may be old', async () => {
    mockPlayerGet.mockImplementation(() => Promise.reject(new RpcError(503, 'INTERNAL_ERROR')));
    renderPage(answer({ called: { matchId: 'm2', tableLabel: '4', opponent: { id: 'p-eva', name: 'Eva Hudáková' } } }));
    await advance(PLAYER_POLL_MS);
    const banner = await screen.findByRole('region', { name: 'called.title' });
    await waitFor(() => expect(banner.textContent).toContain('called.stale'));
  });

  it('TAB-005 AC2: a page woken with data older than two minutes says the call may be old, and a fresh answer clears it', async () => {
    const called = answer({ called: { matchId: 'm2', tableLabel: '4', opponent: { id: 'p-eva', name: 'Eva Hudáková' } } });
    mockPlayerGet.mockImplementation(() => reply(called));
    renderPage(called, { updatedAt: Date.now() - 3 * 60_000 });
    const banner = screen.getByRole('region', { name: 'called.title' });
    expect(banner.textContent).toContain('called.stale');

    document.dispatchEvent(new Event('visibilitychange'));
    await advance(PLAYER_VISIBLE_JITTER_MS);
    await waitFor(() => expect(banner.textContent).not.toContain('called.stale'));
  });

  it('DSH-006 AC2: a refresh event (a call) asks the page again at once, before the timer', async () => {
    mockPlayerGet.mockImplementation(() => reply(answer({ called: { matchId: 'm2', tableLabel: '4', opponent: { id: 'p-eva', name: 'Eva Hudáková' } } })));
    const { client } = renderPage(answer());
    await act(async () => {
      await client.invalidateQueries({ queryKey: liveKeys.player() });
    });
    await waitFor(() => expect(screen.getByRole('region', { name: 'called.title' })).toBeTruthy());
    expect(mockPlayerGet).toHaveBeenCalledTimes(1);
  });

  it('TAB-005 AC2: a call moved to another table is announced again, and a second call of another match is too', async () => {
    mockPlayerGet.mockImplementation(() => reply(answer({ called: { matchId: 'm2', tableLabel: '4', opponent: { id: 'p-eva', name: 'Eva Hudáková' } } })));
    renderPage(answer());
    const region = document.querySelector<HTMLElement>('p.sr-only')!;
    await advance(PLAYER_POLL_MS);
    await waitFor(() => expect(region.textContent).toMatch(/label\\":\\"4\\"/));

    mockPlayerGet.mockImplementation(() => reply(answer({ called: { matchId: 'm2', tableLabel: '5', opponent: { id: 'p-eva', name: 'Eva Hudáková' } } })));
    await advance(PLAYER_POLL_MS);
    await waitFor(() => expect(region.textContent).toMatch(/label\\":\\"5\\"/));

    mockPlayerGet.mockImplementation(() => reply(answer({ called: { matchId: 'm3', tableLabel: '5', opponent: { id: 'p-zuzana', name: 'Zuzana Balážová' } } })));
    await advance(PLAYER_POLL_MS);
    await waitFor(() => expect(region.textContent).toContain('Zuzana Balážová'));
  });
});

describe('DSH-006 AC2: the page asks sooner while a match of the player has no table yet', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConnection.set({ connected: true, wanted: true, since: 0 });
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('DSH-006 AC2: while the socket is down the page asks every 3 s, and every 30 s when it is up again', async () => {
    mockConnection.set({ connected: false, wanted: true, since: 0 });
    mockPlayerGet.mockImplementation(() => reply(answer()));
    renderPage(answer());
    await advance(PLAYER_DOWN_POLL_MS);
    expect(mockPlayerGet).toHaveBeenCalledTimes(1);
    act(() => mockConnection.set({ connected: true, wanted: true, since: 0 }));
    await advance(PLAYER_DOWN_POLL_MS);
    expect(mockPlayerGet).toHaveBeenCalledTimes(1);
    await advance(PLAYER_POLL_MS);
    expect(mockPlayerGet).toHaveBeenCalledTimes(2);
  });

  it('DSH-006 AC2: a match with no table is asked every 10 s, and the page goes back to 30 s once every match has a table', async () => {
    const unplaced = answer({ matches: [match({ id: 'm2', status: 'scheduled', tableId: null })] });
    mockPlayerGet.mockImplementation(() => reply(unplaced));
    renderPage(unplaced);

    await advance(PLAYER_UNPLACED_POLL_MS);
    expect(mockPlayerGet).toHaveBeenCalledTimes(1);

    // dealt and called at once: the next answer has the table, so the page goes back to the 30 s timer
    mockPlayerGet.mockImplementation(() => reply(answer({ called: { matchId: 'm2', tableLabel: '1', opponent: null }, matches: [match({ id: 'm2', status: 'called', called: true, tableId: 't1', tableLabel: '1' })] })));
    await advance(PLAYER_UNPLACED_POLL_MS);
    expect(mockPlayerGet).toHaveBeenCalledTimes(2);
    expect(await screen.findByRole('region', { name: 'called.title' })).toBeTruthy();

    await advance(PLAYER_UNPLACED_POLL_MS);
    expect(mockPlayerGet).toHaveBeenCalledTimes(2);
    await advance(PLAYER_POLL_MS);
    expect(mockPlayerGet).toHaveBeenCalledTimes(3);
  });
});

describe('DSH-006 AC1: the refresh rules of the page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockPlayerGet.mockImplementation(() => reply(answer()));
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('DSH-006 AC1: the token goes only into the request, never into a query key or the title', async () => {
    const { client } = renderPage(answer());
    await advance(PLAYER_POLL_MS);
    expect(mockPlayerGet).toHaveBeenCalled();
    for (const call of mockPlayerGet.mock.calls) {
      expect(call[0]).toEqual({ query: { token: TOKEN } });
    }
    const keys = client.getQueryCache().getAll().map((q) => JSON.stringify(q.queryKey));
    expect(keys.join(' ')).not.toContain(TOKEN);
    expect(document.title).not.toContain(TOKEN);
  });

  it('DSH-006 AC1: a score tap (a table entry written by the live client) causes no request', async () => {
    const { client } = renderPage(answer());
    client.setQueryData(liveKeys.table('t1'), { seq: 5, score: null });
    client.setQueryData(liveKeys.table('t1'), { seq: 6, score: null });
    await advance(PLAYER_VISIBLE_JITTER_MS + 2_000);
    expect(mockPlayerGet).not.toHaveBeenCalled();
  });

  it('DSH-006 AC1: a burst of returns to the front makes one request', async () => {
    renderPage(answer());
    for (let i = 0; i < 4; i++) document.dispatchEvent(new Event('visibilitychange'));
    await advance(PLAYER_VISIBLE_JITTER_MS);
    expect(mockPlayerGet).toHaveBeenCalledTimes(1);
  });

  it('DSH-006 AC1: a failed background refresh keeps the shown data and says it may be old', async () => {
    mockPlayerGet.mockImplementation(() => Promise.reject(new RpcError(503, 'INTERNAL_ERROR')));
    const { onGone } = renderPage(answer());
    await advance(PLAYER_POLL_MS);
    await waitFor(() => expect(screen.getByText('page.stale')).toBeTruthy());
    expect(screen.getByRole('heading', { level: 1, name: 'Jakub Kováč' })).toBeTruthy();
    expect(screen.getByText('group.position|{"position":2}')).toBeTruthy();
    expect(screen.queryByText('unavailableTitle')).toBeNull();
    expect(onGone).not.toHaveBeenCalled();
  });

  it('REG-003 AC4: a NOT_FOUND on a later refresh (the player was deleted or merged) hands over to the neutral page', async () => {
    mockPlayerGet.mockImplementation(() => Promise.reject(new RpcError(404, 'NOT_FOUND')));
    const { onGone } = renderPage(answer());
    await advance(PLAYER_POLL_MS);
    await waitFor(() => expect(onGone).toHaveBeenCalledTimes(1));
  });
});

describe('BUF-008: the player page shows the QR card for the buffet', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConnection.set({ connected: true, wanted: true, since: 0 });
  });
  afterEach(() => cleanup());

  it('BUF-008 AC1, AC3: the personal-link page shows "Tvoj QR kód" drawn from the id the page already has, never the token', () => {
    renderPage(answer());
    const card = screen.getByRole('region', { name: 'qr.heading' });
    expect(within(card).getByRole('img', { name: 'qr.imageLabel' })).toBeTruthy();
    expect(card.innerHTML).not.toContain(TOKEN);
    expect(mockPlayerGet).not.toHaveBeenCalled();
  });
});

describe('ADM-019 AC5: the club player\'s own card says they play outside qualification', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConnection.set({ connected: true, wanted: true, since: 0 });
  });
  afterEach(() => cleanup());

  it('ADM-019 AC5: the ineligible flag puts the note with the group position, and the club mark is never named', () => {
    renderPage(answer({ ineligible: true }));
    expect(screen.getByText('group.ineligible')).toBeTruthy();
    expect(screen.getByText('group.position|{"position":2}')).toBeTruthy();
    expect(document.body.textContent ?? '').not.toMatch(/klub/i);
  });

  it('ADM-019 AC5: a player who is not ineligible has no note', () => {
    renderPage(answer());
    expect(screen.queryByText('group.ineligible')).toBeNull();
  });
});
