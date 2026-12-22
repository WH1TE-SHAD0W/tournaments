// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ScoringScreen } from '../ScoringScreen';
import { refereeMatchesKey } from '../matches-query';
import { LiveProvider } from '@/lib/live/provider';
import { makeLiveClient } from './live-client';
import { readStoredTaps, tapStoreKey } from '../tap-store';
import { peekDiscardedNotice, resetSignOutOutbox } from '../sign-out-outbox';
import { getDeviceId } from '@/lib/device';

// SCO-013 AC1 to AC3 and LIV-003 AC2, AC3 on the scoring screen: the taps wait on the phone while the connection is down,
// the badge says so, a reload keeps them, the replay keeps the order and the request ids, and a conflict or an admin
// edit drops them and shows the server's state. The transport is a fake (`fetch`); the list comes from a fake typed client.

const mockGet = vi.fn();
const mockNavigate = vi.fn();
const mockPreload = vi.fn();
const mockSignOut = vi.fn();
const mockBlocker: { status: 'idle' | 'blocked'; reset?: () => void; proceed?: () => void } = { status: 'idle' };
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
  useRouter: () => ({ preloadRoute: async (...a: unknown[]) => mockPreload(...a), navigate: mockNavigate }),
  useBlocker: () => mockBlocker,
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
vi.mock('@/lib/api', () => ({
  api: { api: { referee: { matches: { $get: (...a: unknown[]) => mockGet(...a) }, signout: { $post: (...a: unknown[]) => mockSignOut(...a) } } } },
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
const panelA = () => screen.getByRole('button', { name: /panel_label.*Jozef Horváth/ }) as HTMLButtonElement;
const panelB = () => screen.getByRole('button', { name: /panel_label.*Mária Kováčová/ }) as HTMLButtonElement;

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
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('SCO-013 AC1: taps made while the connection is down update the score and show the not-synced badge', () => {
  it('SCO-013 AC1: offline taps update the shown score at once and show the badge until the server answers', async () => {
    fetchMock.mockRejectedValue(offline());
    mountWith(match());
    fireEvent.click(await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ }));
    fireEvent.click(panelA());
    expect(panelA().textContent).toContain('5');
    expect(await screen.findByText('score.not_synced')).toBeTruthy();
    expect(screen.getByText('score.pending{"count":2}')).toBeTruthy();
    // The confirmed score is the server's: nothing was counted.
    expect(panelA().textContent).toContain('5');
  });

  it('SCO-013 AC1: a normal online tap in flight shows the pending line but no badge', async () => {
    // The answer does not come yet and no send has failed: the phone is online, so the tap is not an offline tap.
    fetchMock.mockReturnValue(new Promise(() => undefined));
    mountWith(match());
    fireEvent.click(await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ }));
    expect(await screen.findByText('score.pending{"count":1}')).toBeTruthy();
    expect(screen.queryByText('score.not_synced')).toBeNull();
  });

  it('SCO-013 AC1: the badge appears once a send fails, and stays until nothing waits', async () => {
    let failFirst: (reason: unknown) => void = () => undefined;
    fetchMock
      .mockImplementationOnce(() => new Promise((_resolve, reject) => (failFirst = reject)))
      .mockResolvedValue(tapOk(6, [4, 2]));
    mountWith(match());
    fireEvent.click(await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ }));
    expect(screen.queryByText('score.not_synced')).toBeNull();
    // The answer is lost: the same tap is sent again, and from then on the phone says it is not synced.
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    failFirst(offline());
    expect(await screen.findByText('score.not_synced')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('score.not_synced')).toBeNull(), { timeout: 5000 });
  });

  it('SCO-013 AC1: the badge is not shown when no tap waits', async () => {
    fetchMock.mockResolvedValue(tapOk(6, [4, 2]));
    mountWith(match());
    fireEvent.click(await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ }));
    await waitFor(() => expect(screen.queryByText('score.not_synced')).toBeNull());
  });

  it('SCO-013 AC1, LIV-003 AC2: leaving with a tap waiting keeps it on the phone; opening the match again replays it once', async () => {
    fetchMock.mockRejectedValue(offline());
    const proceed = vi.fn();
    mockBlocker.status = 'blocked';
    mockBlocker.proceed = proceed;
    mockBlocker.reset = vi.fn();
    const first = mountWith(match());
    fireEvent.click(await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ }));
    // The leave question is shown; Odísť leaves the screen and the tap stays stored on this phone.
    expect(await screen.findByText('score.leave_title')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'score.leave' }));
    expect(proceed).toHaveBeenCalled();
    const firstId = requestIdOf(fetchMock.mock.calls[0]);
    first.unmount();
    cleanup();
    expect(localStorage.getItem(tapStoreKey('m1', getDeviceId()))).not.toBeNull();

    // The match is opened again on the same phone: the stored tap is put back and sent once more, with the same id.
    mockBlocker.status = 'idle';
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(tapOk(6, [4, 2]));
    mountWith(match());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1), { timeout: 5000 });
    expect(bodyOf(fetchMock.mock.calls[0]).seq).toBe(6);
    expect(requestIdOf(fetchMock.mock.calls[0])).toBe(firstId);
    await waitFor(() => expect(screen.queryByText('score.not_synced')).toBeNull());
    expect(localStorage.getItem(tapStoreKey('m1', getDeviceId()))).toBeNull();
    expect(panelA().textContent).toContain('4');
  });

  it('SCO-001 AC8, SCO-013 AC5: signing out from the header with a tap waiting leaves without a question, sends the tap first with its request id, then signs out', async () => {
    window.history.replaceState(null, '', '/t/t1/referee/match/m1');
    resetSignOutOutbox();
    const steps: string[] = [];
    mockPreload.mockImplementation(() => void steps.push('preload'));
    mockSignOut.mockImplementation(async () => {
      steps.push('signout');
      return { json: async () => ({ success: true }) };
    });
    // The header asks for the organiser session through the same `fetch`: only the taps count here.
    const taps = () => fetchMock.mock.calls.filter((call) => !String(call[0]).includes('get-session'));
    fetchMock.mockRejectedValue(offline());
    const view = mountWith(match());
    mockNavigate.mockImplementation(() => view.unmount());
    fireEvent.click(await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ }));
    expect(await screen.findByText('score.not_synced')).toBeTruthy();
    const firstId = requestIdOf(taps()[0]!);
    // The connection is back as the referee signs out: the tap goes out before the sign-out.
    fetchMock.mockImplementation(async (url: unknown) => {
      if (!String(url).includes('get-session')) steps.push('tap');
      return tapOk(6, [4, 2]);
    });
    fireEvent.click(screen.getAllByText('header.signOutAs.referee')[0]!);
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled(), { timeout: 8000 });
    expect(mockNavigate).toHaveBeenCalledWith(expect.objectContaining({ to: '/t/$tournamentId/referee/pin', replace: true, ignoreBlocker: true }));
    expect(steps.filter((s) => s !== 'preload')).toEqual(['tap', 'signout']);
    expect(new Set(taps().map(requestIdOf))).toEqual(new Set([firstId]));
    expect(localStorage.getItem(tapStoreKey('m1', getDeviceId()))).toBeNull();
    // Everything went out: no warning waits for the PIN screen.
    expect(peekDiscardedNotice()).toBe(false);
  }, 15000);

  it('SCO-013 AC5, AC7: a tap the server refuses during the sign-out is discarded after it succeeds; the PIN screen gets the one warning and nothing is kept', async () => {
    window.history.replaceState(null, '', '/t/t1/referee/match/m1');
    resetSignOutOutbox();
    mockSignOut.mockResolvedValue({ json: async () => ({ success: true }) });
    fetchMock.mockRejectedValue(offline());
    const view = mountWith(match());
    mockNavigate.mockImplementation(() => view.unmount());
    fireEvent.click(await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ }));
    expect(await screen.findByText('score.not_synced')).toBeTruthy();
    // As the referee signs out the server refuses the tap, and the fresh list it waits for does not come in time.
    mockGet.mockReturnValue(new Promise(() => undefined));
    fetchMock.mockImplementation(async (url: unknown) => (String(url).includes('get-session') ? answer(200, null) : answer(409, { code: 'VERSION_CONFLICT' })));
    fireEvent.click(screen.getAllByText('header.signOutAs.referee')[0]!);
    await waitFor(() => expect(mockNavigate).toHaveBeenCalled(), { timeout: 8000 });
    expect(mockSignOut).toHaveBeenCalledTimes(1);
    expect(peekDiscardedNotice()).toBe(true);
    expect(localStorage.getItem(tapStoreKey('m1', getDeviceId()))).toBeNull();
  }, 15000);

  it('SCO-013 AC7: fully offline the sign-out fails, the referee stays signed in and the taps stay waiting', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    window.history.replaceState(null, '', '/t/t1/referee/match/m1');
    resetSignOutOutbox();
    mockSignOut.mockRejectedValue(offline());
    fetchMock.mockRejectedValue(offline());
    mountWith(match());
    fireEvent.click(await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ }));
    expect(await screen.findByText('score.not_synced')).toBeTruthy();
    fireEvent.click(screen.getAllByText('header.signOutAs.referee')[0]!);
    await vi.advanceTimersByTimeAsync(11_000);
    expect(await screen.findByText('header.signOutFailed')).toBeTruthy();
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getByText('score.not_synced')).toBeTruthy();
    expect(readStoredTaps(localStorage, tapStoreKey('m1', getDeviceId()))?.taps).toHaveLength(1);
    expect(peekDiscardedNotice()).toBe(false);
  }, 15000);

  it('SCO-013 AC1, LIV-003 AC2: a reload (remount) keeps the waiting taps and the badge, and the taps are sent again', async () => {
    fetchMock.mockRejectedValue(offline());
    const first = mountWith(match());
    fireEvent.click(await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ }));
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
    fireEvent.click(await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ }));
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
    fireEvent.click(await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ }));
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
    fireEvent.click(await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ }));
    expect(await screen.findByText('score.lost')).toBeTruthy();
    expect(await screen.findByText('score.not_synced')).toBeTruthy();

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
