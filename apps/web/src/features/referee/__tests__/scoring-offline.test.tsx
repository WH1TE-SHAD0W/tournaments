// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ScoringScreen } from '../ScoringScreen';
import { refereeMatchesKey } from '../matches-query';
import { LiveProvider } from '@/lib/live/provider';
import { makeLiveClient } from './live-client';
import { tapStoreKey } from '../tap-store';
import { getDeviceId } from '@/lib/device';

// SCO-013 AC1 to AC3 and LIV-003 AC2, AC3 on the scoring screen: the taps wait on the phone while the connection is down,
// the badge says so, a reload keeps them, the replay keeps the order and the request ids, and a conflict or an admin
// edit drops them and shows the server's state. The transport is a fake (`fetch`); the list comes from a fake typed client.

const mockGet = vi.fn();
const mockNavigate = vi.fn();
const mockBlocker: { status: 'idle' | 'blocked'; reset?: () => void; proceed?: () => void } = { status: 'idle' };
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
  useBlocker: () => mockBlocker,
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
vi.mock('@/lib/api', () => ({
  api: { api: { referee: { matches: { $get: (...a: unknown[]) => mockGet(...a) } } } },
}));
const stableT = (key: string, options?: Record<string, unknown>) => (options ? `${key}${JSON.stringify(options)}` : key);
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: stableT }) }));

const fetchMock = vi.fn();

const match = (over: Record<string, unknown> = {}) => ({
  id: 'm1', version: 3, status: 'in_play', stage: 'group', round: 1, queuePosition: 0, divisionName: 'Muži 18-35', groupName: 'Skupina A',
  playerA: { id: 'a', name: 'Jozef Horváth' }, playerB: { id: 'b', name: 'Mária Kováčová' }, refereeName: 'Dušan Hudák', lock: 'own',
  calledAt: null, noShowAt: null, bestOf: 3,
  score: { currentSet: 1, pointsA: 3, pointsB: 2, setsA: 0, setsB: 0, lastTapSeq: 5 }, ...over,
});

const listOf = (m: Record<string, unknown> | null) => ({ tables: [{ id: 't1', label: '1', status: 'in_play', matches: m ? [m] : [] }], rest: [] });

function mountWith(m: Record<string, unknown> | null, client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  mockGet.mockResolvedValue({ json: async () => listOf(m) });
  const live = makeLiveClient(client);
  const view = render(
    <QueryClientProvider client={client}>
      <LiveProvider client={live.client}><ScoringScreen matchId="m1" /></LiveProvider>
    </QueryClientProvider>,
  );
  return { ...view, client };
}

const answer = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, headers: new Headers(), json: async () => body });
const offline = () => new TypeError('network lost');
const tapOk = (seq: number, points: [number, number]) => answer(200, {
  tap: { seq, version: 3, currentSet: 1, points, sets: [0, 0], server: 'A', setFinished: false, matchWon: false },
});

const requestIdOf = (call: unknown[]) => (call[1] as { headers: Record<string, string> }).headers['X-Request-ID'];
const bodyOf = (call: unknown[]) => JSON.parse((call[1] as { body: string }).body) as { seq: number; player: 'A' | 'B'; version: number };
const panelA = () => screen.getByRole('button', { name: /Jozef Horváth/ }) as HTMLButtonElement;
const panelB = () => screen.getByRole('button', { name: /Mária Kováčová/ }) as HTMLButtonElement;

beforeEach(() => {
  // The waiting taps are kept per match and device (SCO-013 AC1): every test starts with nothing stored.
  localStorage.clear();
  fetchMock.mockReset();
  mockGet.mockReset();
  mockNavigate.mockReset();
  mockBlocker.status = 'idle';
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('SCO-013 AC1: taps made while the connection is down update the score and show the not-synced badge', () => {
  it('SCO-013 AC1: offline taps update the shown score at once and show the badge until the server answers', async () => {
    fetchMock.mockRejectedValue(offline());
    mountWith(match());
    fireEvent.click(await screen.findByRole('button', { name: /Jozef Horváth/ }));
    fireEvent.click(panelA());
    expect(panelA().textContent).toContain('5');
    expect(await screen.findByText('score.not_synced')).toBeTruthy();
    expect(screen.getByText('score.pending{"count":2}')).toBeTruthy();
    // The confirmed score is the server's: nothing was counted.
    expect(panelA().textContent).toContain('5');
  });

  it('SCO-013 AC1: the badge is not shown when no tap waits', async () => {
    fetchMock.mockResolvedValue(tapOk(6, [4, 2]));
    mountWith(match());
    fireEvent.click(await screen.findByRole('button', { name: /Jozef Horváth/ }));
    await waitFor(() => expect(screen.queryByText('score.not_synced')).toBeNull());
  });

  it('SCO-013 AC1, LIV-003 AC2: a reload (remount) keeps the waiting taps and the badge, and the taps are sent again', async () => {
    fetchMock.mockRejectedValue(offline());
    const first = mountWith(match());
    fireEvent.click(await screen.findByRole('button', { name: /Jozef Horváth/ }));
    fireEvent.click(panelA());
    expect(await screen.findByText('score.not_synced')).toBeTruthy();
    expect(localStorage.getItem(tapStoreKey('m1', getDeviceId()))).not.toBeNull();
    first.unmount();
    cleanup();

    mountWith(match());
    expect(await screen.findByText('score.not_synced')).toBeTruthy();
    expect(await screen.findByText('score.pending{"count":2}')).toBeTruthy();
    expect(panelA().textContent).toContain('5');
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(2), { timeout: 5000 });
  });
});

describe('LIV-003 AC2, AC3: the replay goes in order with the same request ids and sequence numbers, and the badge clears', () => {
  it('LIV-003 AC2, AC3: when the connection is back, the taps are replayed in order with the same X-Request-ID and seq, and the badge clears', async () => {
    let online = false;
    let points: [number, number] = [3, 2];
    let failures = 0;
    fetchMock.mockImplementation(async (_url: string, init: { body: string }) => {
      if (!online) {
        failures += 1;
        if (failures >= 2) online = true;
        throw offline();
      }
      const sent = JSON.parse(init.body) as { seq: number; player: 'A' | 'B' };
      points = sent.player === 'A' ? [points[0] + 1, points[1]] : [points[0], points[1] + 1];
      return tapOk(sent.seq, points);
    });
    mountWith(match());
    fireEvent.click(await screen.findByRole('button', { name: /Jozef Horváth/ }));
    fireEvent.click(panelB());
    expect(await screen.findByText('score.not_synced')).toBeTruthy();

    await waitFor(() => expect(screen.queryByText('score.not_synced')).toBeNull(), { timeout: 8000 });
    await waitFor(() => expect(panelB().textContent).toContain('3'));

    const calls = fetchMock.mock.calls;
    // The first tap was sent until it was answered (two failures), then the second one: seq 6 then seq 7, in order.
    const sentOk = calls.slice(failures);
    expect(sentOk.map(bodyOf).map((b) => b.seq)).toEqual([6, 7]);
    expect(sentOk.map((c) => bodyOf(c).player)).toEqual(['A', 'B']);
    // Every retry of a tap carries the same request id and seq.
    const firstId = requestIdOf(calls[0]);
    expect(calls.slice(0, failures).every((c) => requestIdOf(c) === firstId && bodyOf(c).seq === 6)).toBe(true);
    expect(requestIdOf(sentOk[0])).toBe(firstId);
    expect(requestIdOf(sentOk[1])).not.toBe(firstId);
    expect(localStorage.getItem(tapStoreKey('m1', getDeviceId()))).toBeNull();
  }, 15000);
});

describe('SCO-013 AC3: a conflict or an admin edit while taps wait drops them and shows the server state with the warning', () => {
  it('SCO-013 AC3: a 409 STALE_VERSION drops the waiting taps, shows the server state and the stale warning', async () => {
    fetchMock.mockResolvedValueOnce(answer(409, {
      code: 'STALE_VERSION',
      match: { version: 4, bestOf: 3, live: { currentSet: 1, pointsA: 4, pointsB: 2, lastTapSeq: 6 }, games: [] },
    }));
    mountWith(match());
    mockGet.mockImplementation(() => new Promise(() => undefined));
    fireEvent.click(await screen.findByRole('button', { name: /Jozef Horváth/ }));
    expect(await screen.findByText('score.stale')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('score.stale');
    expect(screen.queryByText('score.not_synced')).toBeNull();
    expect(screen.queryByText(/score\.pending/)).toBeNull();
    expect(panelA().textContent).toContain('4');
    expect(localStorage.getItem(tapStoreKey('m1', getDeviceId()))).toBeNull();
  });

  it('SCO-013 AC3: an admin version change while taps wait drops them, shows the server state and the stale warning', async () => {
    fetchMock.mockRejectedValue(offline());
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mountWith(match(), client);
    fireEvent.click(await screen.findByRole('button', { name: /Jozef Horváth/ }));
    expect(await screen.findByText('score.lost')).toBeTruthy();
    expect(screen.getByText('score.not_synced')).toBeTruthy();

    // The admin edits the match (version 4): the next list carries the server's score, with the taps not counted.
    mockGet.mockResolvedValue({ json: async () => listOf(match({ version: 4, score: { currentSet: 1, pointsA: 5, pointsB: 1, setsA: 0, setsB: 0, lastTapSeq: 5 } })) });
    await client.invalidateQueries({ queryKey: refereeMatchesKey });

    expect(await screen.findByText('score.stale')).toBeTruthy();
    expect(screen.queryByText('score.not_synced')).toBeNull();
    expect(panelA().textContent).toContain('5');
    await waitFor(() => expect(screen.queryByText(/score\.pending/)).toBeNull());
    expect(localStorage.getItem(tapStoreKey('m1', getDeviceId()))).toBeNull();
  }, 15000);
});
