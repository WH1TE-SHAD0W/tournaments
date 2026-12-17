// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import { act, cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ScoringScreen } from '../ScoringScreen';
import { refereeMatchesKey } from '../matches-query';
import { LiveProvider } from '@/lib/live/provider';
import { makeLiveClient } from './live-client';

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

function renderScreen(m: Record<string, unknown> | null, client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  mockGet.mockResolvedValue({ json: async () => ({ tables: [{ id: 't1', label: '1', status: 'in_play', matches: m ? [m] : [] }], rest: [] }) });
  const live = makeLiveClient(client);
  return render(
    <QueryClientProvider client={client}>
      <LiveProvider client={live.client}><ScoringScreen matchId="m1" /></LiveProvider>
    </QueryClientProvider>,
  );
}

const tapOk = (seq: number, points: [number, number], extra: Record<string, unknown> = {}) => ({
  ok: true,
  status: 200,
  headers: new Headers(),
  json: async () => ({ tap: { seq, version: 3, currentSet: 1, points, sets: [0, 0], server: 'A', setFinished: false, matchWon: false, ...extra } }),
});

/** A fake answer with a status and a JSON body, as the server gives it. */
const answer = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, headers: new Headers(), json: async () => body });

const tapBody = (call: unknown[]) => JSON.parse((call[1] as { body: string }).body) as { seq: number; player: 'A' | 'B'; version: number };
const requestId = (call: unknown[]) => (call[1] as { headers: Record<string, string> }).headers['X-Request-ID'];

beforeEach(() => {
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

describe('SCO-005 AC1: the scoring screen shows two panels and taps add one point each', () => {
  it('SCO-005 AC1: a tap shows the point at once as pending, then the server answer confirms it', async () => {
    let resolveTap: (v: unknown) => void = () => undefined;
    fetchMock.mockImplementation(() => new Promise((resolve) => (resolveTap = resolve)));
    renderScreen(match());
    const panelA = await screen.findByRole('button', { name: /Jozef Horváth/ });
    fireEvent.click(panelA);
    expect(panelA.textContent).toContain('4');
    expect(await screen.findByText('score.pending{"count":1}')).toBeTruthy();
    resolveTap(tapOk(6, [4, 2]));
    await waitFor(() => expect(screen.queryByText('score.pending{"count":1}')).toBeNull());
    expect(tapBody(fetchMock.mock.calls[0])).toMatchObject({ version: 3, seq: 6, player: 'A' });
  });

  it('LIV-003 AC3: a lost answer is sent again with the same request id and seq, and the screen says it is not confirmed yet', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('network')).mockResolvedValueOnce(tapOk(6, [4, 2]));
    renderScreen(match());
    fireEvent.click(await screen.findByRole('button', { name: /Jozef Horváth/ }));
    expect(await screen.findByText('score.lost')).toBeTruthy();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2), { timeout: 3000 });
    expect(requestId(fetchMock.mock.calls[1])).toBe(requestId(fetchMock.mock.calls[0]));
    expect(tapBody(fetchMock.mock.calls[1]).seq).toBe(6);
  });

  it('LIV-003 AC3: a 520 or a 503 from a gateway is no answer: the same tap is sent again with the same id', async () => {
    fetchMock.mockResolvedValueOnce(answer(520, { code: 'INTERNAL_ERROR' })).mockResolvedValueOnce(tapOk(6, [4, 2]));
    renderScreen(match());
    fireEvent.click(await screen.findByRole('button', { name: /Jozef Horváth/ }));
    expect(await screen.findByText('score.lost')).toBeTruthy();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2), { timeout: 3000 });
    expect(requestId(fetchMock.mock.calls[1])).toBe(requestId(fetchMock.mock.calls[0]));
    expect(screen.queryByText('score.refused_unknown')).toBeNull();
  });

  it('LIV-003 AC2: a fast burst of taps is sent one at a time, in order, each with the next seq', async () => {
    let seq = 5;
    fetchMock.mockImplementation(async (_url: string, init: { body: string }) => {
      const sent = JSON.parse(init.body) as { seq: number; player: 'A' | 'B' };
      seq = sent.seq;
      return tapOk(sent.seq, [sent.player === 'A' ? 3 + (sent.seq - 5) : 2, sent.player === 'B' ? 2 + (sent.seq - 5) : 2]);
    });
    renderScreen(match());
    const panelA = await screen.findByRole('button', { name: /Jozef Horváth/ });
    fireEvent.click(panelA);
    fireEvent.click(panelA);
    fireEvent.click(panelA);
    await waitFor(() => expect(seq).toBe(8));
    expect(fetchMock.mock.calls.map((c) => tapBody(c).seq)).toEqual([6, 7, 8]);
  });
});

describe('SCO-005 AC2, AC4, SCO-004 AC4: the score, Undo, and every refusal says what happened', () => {
  it('SCO-005 AC2: sets won and the set are shown, and Undo is visible but disabled until it is wired', async () => {
    renderScreen(match());
    await screen.findByRole('button', { name: /Jozef Horváth/ });
    expect((screen.getByRole('button', { name: 'score.undo' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('score.set_line{"set":1}')).toBeTruthy();
    expect(screen.getByText('score.undo_later')).toBeTruthy();
  });

  it('SCO-005 AC2: the set chips follow the format of the match: best of 3 shows three chips', async () => {
    renderScreen(match({ bestOf: 3, score: { currentSet: 2, pointsA: 1, pointsB: 0, setsA: 1, setsB: 0, lastTapSeq: 12 } }));
    await screen.findByRole('button', { name: /Jozef Horváth/ });
    const chips = Array.from(document.querySelectorAll('.ref-game-chip')).map((c) => c.textContent);
    expect(chips).toEqual(['01', '02', '03']);
    expect(document.querySelector('.ref-game-chip.game-done')?.textContent).toBe('01');
  });

  it('SCO-004 AC4: a stale version says the taps did not count; the taps wait until the list is fresh', async () => {
    // The refetch after the refusal does not come back in this test: the taps stay held until it does.
    fetchMock.mockResolvedValueOnce(answer(409, { code: 'STALE_VERSION', match: { version: 4, bestOf: 3, live: { currentSet: 1, pointsA: 3, pointsB: 2, lastTapSeq: 5 }, games: [] } }));
    renderScreen(match());
    const panel = await screen.findByRole('button', { name: /Jozef Horváth/ });
    mockGet.mockImplementation(() => new Promise(() => undefined));
    fireEvent.click(panel);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('score.stale');
    expect(screen.getByText('score.dropped{"count":1}')).toBeTruthy();
    expect(screen.getByText('score.refreshing')).toBeTruthy();
    expect((screen.getByRole('button', { name: /Jozef Horváth/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('LIV-003 AC2: a CONFLICT on a tap that was never sent without an answer says it did not count; no notice claims a count', async () => {
    fetchMock.mockResolvedValueOnce(answer(409, { code: 'CONFLICT', match: { version: 3, bestOf: 3, live: { currentSet: 1, pointsA: 4, pointsB: 2, lastTapSeq: 11 }, games: [] } }));
    renderScreen(match());
    fireEvent.click(await screen.findByRole('button', { name: /Jozef Horváth/ }));
    expect(await screen.findByText('score.conflict_lost')).toBeTruthy();
    expect(screen.queryByText('score.conflict_counted')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('score.conflict_lost');
  });

  it('LIV-003 AC2: a CONFLICT after a lost answer cannot say whether the tap counted', async () => {
    fetchMock
      .mockRejectedValueOnce(new TypeError('network'))
      .mockResolvedValueOnce(answer(409, { code: 'CONFLICT', match: { version: 3, bestOf: 3, live: { currentSet: 1, pointsA: 3, pointsB: 2, lastTapSeq: 5 }, games: [] } }));
    renderScreen(match());
    fireEvent.click(await screen.findByRole('button', { name: /Jozef Horváth/ }));
    expect(await screen.findByText('score.conflict_unknown')).toBeTruthy();
  });

  it('SCO-004 AC4: MATCH_LOCKED stops the panels and says another phone took the match over', async () => {
    fetchMock.mockResolvedValueOnce(answer(409, { code: 'MATCH_LOCKED', match: { version: 3, bestOf: 3, live: { currentSet: 1, pointsA: 3, pointsB: 2, lastTapSeq: 5 }, games: [] } }));
    renderScreen(match());
    fireEvent.click(await screen.findByRole('button', { name: /Jozef Horváth/ }));
    expect(await screen.findByText('score.locked')).toBeTruthy();
    expect((screen.getByRole('button', { name: /Jozef Horváth/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('MATCH_LOCKED with three taps waiting: the notice says three did not count', async () => {
    fetchMock.mockResolvedValueOnce(answer(409, { code: 'MATCH_LOCKED', match: { version: 3, bestOf: 3, live: { currentSet: 1, pointsA: 3, pointsB: 2, lastTapSeq: 5 }, games: [] } }));
    renderScreen(match());
    const panel = await screen.findByRole('button', { name: /Jozef Horváth/ });
    fireEvent.click(panel);
    fireEvent.click(panel);
    fireEvent.click(panel);
    expect(await screen.findByText('score.dropped{"count":3}')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('SCO-005 AC4: a 401 shows the session notice; the screen goes to the PIN only after "Rozumiem"', async () => {
    fetchMock.mockResolvedValueOnce(answer(401, { code: 'UNAUTHORIZED' }));
    renderScreen(match());
    fireEvent.click(await screen.findByRole('button', { name: /Jozef Horváth/ }));
    expect(await screen.findByText('score.notice_session')).toBeTruthy();
    expect(mockNavigate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'score.notice_ok' }));
    expect(mockNavigate).toHaveBeenCalledWith({ to: '/referee/pin', replace: true });
  });

  it('SCO-005 AC4: a finished set takes no more taps and says confirming the set is not available here yet', async () => {
    renderScreen(match({ score: { currentSet: 1, pointsA: 11, pointsB: 0, setsA: 0, setsB: 0, lastTapSeq: 20 } }));
    expect(await screen.findByText('score.set_finished')).toBeTruthy();
    expect((screen.getByRole('button', { name: /Jozef Horváth/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('SCO-007 AC1: a set that would win the match on the list is "won", after a reload too', async () => {
    renderScreen(match({ score: { currentSet: 2, pointsA: 11, pointsB: 4, setsA: 1, setsB: 0, lastTapSeq: 20 } }));
    expect(await screen.findByText('score.match_won')).toBeTruthy();
    expect(screen.queryByText('score.set_finished')).toBeNull();
  });
});

describe('SCO-003 AC3, SCO-004 AC2: a match that is not this phone\'s to score is not tapped, and the screen says which', () => {
  it('SCO-003 AC3: a match in play held by another phone shows the other holder, the score from the list, and no tappable panel', async () => {
    renderScreen(match({ lock: 'other', refereeName: 'Eva Mrázová', score: { currentSet: 1, pointsA: 6, pointsB: 4, setsA: 0, setsB: 0, lastTapSeq: null } }));
    expect(await screen.findByText('score.other_holder')).toBeTruthy();
    expect((screen.getByRole('button', { name: /Jozef Horváth/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('SCO-003 AC3: a called match is not in play; it says the match has not started', async () => {
    renderScreen(match({ status: 'called', lock: 'none', score: null }));
    expect(await screen.findByText('score.not_started')).toBeTruthy();
    expect(screen.queryByText('match.live')).toBeNull();
  });

  it('SCO-003 AC3: a queued match is never shown as in play', async () => {
    renderScreen(match({ status: 'scheduled', lock: 'none', score: null }));
    expect(await screen.findByText('score.not_started')).toBeTruthy();
    expect(screen.queryByText('match.live')).toBeNull();
  });

  it('SCO-003 AC3: a match that is not in the list (finished, or gone) says so', async () => {
    renderScreen(null);
    expect(await screen.findByText('score.not_found')).toBeTruthy();
  });

  it('SCO-004 AC2: an expired lock held by another phone says the takeover is not on this screen', async () => {
    renderScreen(match({ lock: 'expired', refereeName: 'Eva Mrázová' }));
    expect(await screen.findByText('score.expired_holder')).toBeTruthy();
  });

  it('SCO-003 AC3: the referee name is on the match line of a live match', async () => {
    renderScreen(match());
    expect(await screen.findByText('match.referee_line{"name":"Dušan Hudák"}')).toBeTruthy();
    expect(screen.getByText('match.live')).toBeTruthy();
  });

  it('SCO-003 AC3: opening right after a start never shows the stale "not started" of a cached list; it waits for a list fetched after mount', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    // The cached list is from before the start: the match is still called.
    client.setQueryData(refereeMatchesKey, { tables: [{ id: 't1', label: '1', status: 'in_play', matches: [match({ status: 'called', lock: 'none', score: null })] }], rest: [] });
    let release: (v: unknown) => void = () => undefined;
    mockGet.mockImplementation(() => new Promise((resolve) => (release = resolve)));
    const live = makeLiveClient(client);
    render(
      <QueryClientProvider client={client}>
        <LiveProvider client={live.client}><ScoringScreen matchId="m1" /></LiveProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByText('list.loading')).toBeTruthy();
    expect(screen.queryByText('score.not_started')).toBeNull();
    await act(async () => release({ json: async () => ({ tables: [{ id: 't1', label: '1', status: 'in_play', matches: [match()] }], rest: [] }) }));
    expect(await screen.findByRole('button', { name: /Jozef Horváth/ })).toBeTruthy();
    expect(screen.queryByText('score.not_started')).toBeNull();
  });

  it('SCO-003 AC3: a match opened seconds after the list loaded is shown, although the cached list is not stale yet', async () => {
    // The app's query client (queryClient.ts) keeps a list fresh for 5 s; the screen must still ask for a new one.
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 5_000 } } });
    client.setQueryData(refereeMatchesKey, { tables: [{ id: 't1', label: '1', status: 'in_play', matches: [match()] }], rest: [] });
    renderScreen(match(), client);
    expect(await screen.findByRole('button', { name: /Jozef Horváth/ })).toBeTruthy();
    expect(mockGet).toHaveBeenCalled();
  });

  it('SCO-004 AC4: a 401 after a lost answer does not say that the point did not count', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('network')).mockResolvedValueOnce(answer(401, { code: 'UNAUTHORIZED' }));
    renderScreen(match());
    fireEvent.click(await screen.findByRole('button', { name: /Jozef Horváth/ }));
    expect(await screen.findByText('score.notice_session', {}, { timeout: 3000 })).toBeTruthy();
    expect(screen.getByText('score.last_unsure')).toBeTruthy();
    expect(screen.queryByText(/score\.dropped/)).toBeNull();
  });

  it('the list fails: the screen says so and offers a retry', async () => {
    mockGet.mockRejectedValue(new TypeError('network'));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const live = makeLiveClient(client);
    render(
      <QueryClientProvider client={client}>
        <LiveProvider client={live.client}><ScoringScreen matchId="m1" /></LiveProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText('score.load_error', {}, { timeout: 4000 })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'score.retry' })).toBeTruthy();
  });
});

describe('SCO-005 AC4: leaving with taps waiting asks first; the points are not dropped in silence', () => {
  it('leaving the screen in the app with a tap waiting shows the question; Zostať keeps the screen and Odísť leaves', async () => {
    fetchMock.mockReturnValue(new Promise(() => undefined));
    mockBlocker.status = 'blocked';
    mockBlocker.reset = vi.fn();
    mockBlocker.proceed = vi.fn();
    renderScreen(match());
    expect(await screen.findByText('score.leave_title')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'score.stay' }));
    expect(mockBlocker.reset).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'score.leave' }));
    expect(mockBlocker.proceed).toHaveBeenCalled();
  });
});

describe('LIV-003 AC3: the 30 s hint asks the referee to call the desk while the retries go on', () => {
  it('after 30 s without an answer for the same tap the screen asks to call the desk, and keeps sending it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fetchMock.mockRejectedValue(new TypeError('network'));
    renderScreen(match());
    const panel = await screen.findByRole('button', { name: /Jozef Horváth/ });
    fireEvent.click(panel);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(31_000);
    });
    expect(screen.getByText('score.call_desk')).toBeTruthy();
    expect(fetchMock.mock.calls.length).toBeGreaterThan(2);
    expect(new Set(fetchMock.mock.calls.map((c) => requestId(c))).size).toBe(1);
  });
});
