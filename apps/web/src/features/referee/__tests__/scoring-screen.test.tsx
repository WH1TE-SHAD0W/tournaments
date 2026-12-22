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
  useRouter: () => ({ preloadRoute: async () => undefined, navigate: mockNavigate }),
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
  // Waiting taps are kept per match and device (SCO-013 AC1): a test must not find the taps of another one.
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

describe('SCO-005 AC1: the scoring screen shows two panels and taps add one point each', () => {
  it('SCO-005 AC1: a tap shows the point at once as pending, then the server answer confirms it', async () => {
    let resolveTap: (v: unknown) => void = () => undefined;
    fetchMock.mockImplementation(() => new Promise((resolve) => (resolveTap = resolve)));
    renderScreen(match());
    const panelA = await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ });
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
    fireEvent.click(await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ }));
    expect(await screen.findByText('score.lost')).toBeTruthy();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2), { timeout: 3000 });
    expect(requestId(fetchMock.mock.calls[1])).toBe(requestId(fetchMock.mock.calls[0]));
    expect(tapBody(fetchMock.mock.calls[1]).seq).toBe(6);
  });

  it('LIV-003 AC3: a 520 or a 503 from a gateway is no answer: the same tap is sent again with the same id', async () => {
    fetchMock.mockResolvedValueOnce(answer(520, { code: 'INTERNAL_ERROR' })).mockResolvedValueOnce(tapOk(6, [4, 2]));
    renderScreen(match());
    fireEvent.click(await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ }));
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
    const panelA = await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ });
    fireEvent.click(panelA);
    fireEvent.click(panelA);
    fireEvent.click(panelA);
    await waitFor(() => expect(seq).toBe(8));
    expect(fetchMock.mock.calls.map((c) => tapBody(c).seq)).toEqual([6, 7, 8]);
  });
});

describe('SCO-005 AC2, AC4, SCO-004 AC4: the score, Undo, and every refusal says what happened', () => {
  it('SCO-005 AC2, SCO-008 AC1: sets won and the points are shown on each card, and Undo is on for a confirmed score', async () => {
    renderScreen(match());
    const panelA = await screen.findByRole('button', { name: 'score.panel_label{"name":"Jozef Horváth","sets":0,"points":3}' });
    expect(panelA.querySelector('.ref-sets-won')?.textContent).toBe('0score.sets');
    expect(panelA.querySelector('.ref-current-points')?.textContent).toBe('3');
    expect((screen.getByRole('button', { name: 'score.undo' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText('score.undo_later')).toBeNull();
  });

  it('SCO-005 AC2, AC5 (#1314): the sets won stand on each card and there is no set strip (no "Set N", set chips or sets score)', async () => {
    renderScreen(match({ bestOf: 3, score: { currentSet: 2, pointsA: 1, pointsB: 0, setsA: 1, setsB: 0, lastTapSeq: 12 } }));
    const panelA = await screen.findByRole('button', { name: 'score.panel_label{"name":"Jozef Horváth","sets":1,"points":1}' });
    const panelB = screen.getByRole('button', { name: 'score.panel_label{"name":"Mária Kováčová","sets":0,"points":0}' });
    expect(panelA.querySelector('.ref-sets-won b')?.textContent).toBe('1');
    expect(panelB.querySelector('.ref-sets-won b')?.textContent).toBe('0');
    expect(document.querySelector('.ref-game-summary')).toBeNull();
    expect(document.querySelectorAll('.ref-game-chip')).toHaveLength(0);
    expect(screen.queryByText(/score\.set_line|score\.sets_sep/)).toBeNull();
  });

  it('SCO-005 AC5 (#1314): the points sit in the fit box; a two-digit score is marked to shrink to the card width', async () => {
    renderScreen(match({ score: { currentSet: 1, pointsA: 9, pointsB: 11, setsA: 0, setsB: 0, lastTapSeq: 20 } }));
    const panelA = await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ });
    const panelB = screen.getByRole('button', { name: /panel_label.*Mária Kováčová/ });
    expect(panelA.querySelector('.ref-points-fit > .ref-current-points')?.getAttribute('data-digits')).toBe('1');
    expect(panelB.querySelector('.ref-points-fit > .ref-current-points')?.getAttribute('data-digits')).toBe('2');
    expect(panelB.querySelector('.ref-current-points')?.textContent).toBe('11');
  });

  it('SCO-004 AC4: a stale version says the taps did not count; the taps wait until the list is fresh', async () => {
    // The refetch after the refusal does not come back in this test: the taps stay held until it does.
    fetchMock.mockResolvedValueOnce(answer(409, { code: 'STALE_VERSION', match: { version: 4, bestOf: 3, live: { currentSet: 1, pointsA: 3, pointsB: 2, lastTapSeq: 5 }, games: [] } }));
    renderScreen(match());
    const panel = await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ });
    mockGet.mockImplementation(() => new Promise(() => undefined));
    fireEvent.click(panel);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('score.stale');
    expect(screen.getByText('score.dropped{"count":1}')).toBeTruthy();
    expect(screen.getByText('score.refreshing')).toBeTruthy();
    expect((screen.getByRole('button', { name: /panel_label.*Jozef Horváth/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('LIV-003 AC2: a CONFLICT on a tap that was never sent without an answer says it did not count; no notice claims a count', async () => {
    fetchMock.mockResolvedValueOnce(answer(409, { code: 'CONFLICT', match: { version: 3, bestOf: 3, live: { currentSet: 1, pointsA: 4, pointsB: 2, lastTapSeq: 11 }, games: [] } }));
    renderScreen(match());
    fireEvent.click(await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ }));
    expect(await screen.findByText('score.conflict_lost')).toBeTruthy();
    expect(screen.queryByText('score.conflict_counted')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('score.conflict_lost');
  });

  it('LIV-003 AC2: a CONFLICT after a lost answer cannot say whether the tap counted', async () => {
    fetchMock
      .mockRejectedValueOnce(new TypeError('network'))
      .mockResolvedValueOnce(answer(409, { code: 'CONFLICT', match: { version: 3, bestOf: 3, live: { currentSet: 1, pointsA: 3, pointsB: 2, lastTapSeq: 5 }, games: [] } }));
    renderScreen(match());
    fireEvent.click(await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ }));
    expect(await screen.findByText('score.conflict_unknown')).toBeTruthy();
  });

  it('SCO-004 AC4: MATCH_LOCKED stops the panels and says another phone took the match over', async () => {
    fetchMock.mockResolvedValueOnce(answer(409, { code: 'MATCH_LOCKED', match: { version: 3, bestOf: 3, live: { currentSet: 1, pointsA: 3, pointsB: 2, lastTapSeq: 5 }, games: [] } }));
    renderScreen(match());
    fireEvent.click(await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ }));
    expect(await screen.findByText('score.locked')).toBeTruthy();
    expect((screen.getByRole('button', { name: /panel_label.*Jozef Horváth/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('SCO-004 AC4: after a takeover the old phone\'s next tap is refused: it shows score.locked, the panels stop, and a link goes back to the list', async () => {
    fetchMock.mockResolvedValueOnce(answer(409, { code: 'MATCH_LOCKED', match: { version: 4, bestOf: 3, live: { currentSet: 1, pointsA: 3, pointsB: 2, lastTapSeq: 5 }, games: [] } }));
    renderScreen(match());
    fireEvent.click(await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ }));
    expect(await screen.findByText('score.locked')).toBeTruthy();
    expect(screen.getAllByRole('alert').some((el) => el.textContent?.includes('score.notice_locked'))).toBe(true);
    expect((screen.getByRole('button', { name: /panel_label.*Jozef Horváth/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(document.querySelector('a[href="/t/$tournamentId/referee"]')).not.toBeNull();
  });

  it('MATCH_LOCKED with three taps waiting: the notice says three did not count', async () => {
    fetchMock.mockResolvedValueOnce(answer(409, { code: 'MATCH_LOCKED', match: { version: 3, bestOf: 3, live: { currentSet: 1, pointsA: 3, pointsB: 2, lastTapSeq: 5 }, games: [] } }));
    renderScreen(match());
    const panel = await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ });
    fireEvent.click(panel);
    fireEvent.click(panel);
    fireEvent.click(panel);
    expect(await screen.findByText('score.dropped{"count":3}')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('SCO-005 AC4: a 401 shows the session notice; the screen goes to the PIN only after "Rozumiem"', async () => {
    fetchMock.mockResolvedValueOnce(answer(401, { code: 'UNAUTHORIZED' }));
    renderScreen(match());
    fireEvent.click(await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ }));
    expect(await screen.findByText('score.notice_session')).toBeTruthy();
    expect(mockNavigate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'score.notice_ok' }));
    expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/referee/pin', params: { tournamentId: '' }, replace: true });
  });

  it('SCO-005 AC4: a finished set takes no more taps and says confirming the set is not available here yet', async () => {
    renderScreen(match({ score: { currentSet: 1, pointsA: 11, pointsB: 0, setsA: 0, setsB: 0, lastTapSeq: 20 } }));
    expect(await screen.findByText('score.set_finished')).toBeTruthy();
    expect((screen.getByRole('button', { name: /panel_label.*Jozef Horváth/ }) as HTMLButtonElement).disabled).toBe(true);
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
    expect((screen.getByRole('button', { name: /panel_label.*Jozef Horváth/ }) as HTMLButtonElement).disabled).toBe(true);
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
    expect(await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ })).toBeTruthy();
    expect(screen.queryByText('score.not_started')).toBeNull();
  });

  it('SCO-003 AC3: a match opened seconds after the list loaded is shown, although the cached list is not stale yet', async () => {
    // The app's query client (queryClient.ts) keeps a list fresh for 5 s; the screen must still ask for a new one.
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 5_000 } } });
    client.setQueryData(refereeMatchesKey, { tables: [{ id: 't1', label: '1', status: 'in_play', matches: [match()] }], rest: [] });
    renderScreen(match(), client);
    expect(await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ })).toBeTruthy();
    expect(mockGet).toHaveBeenCalled();
  });

  it('SCO-004 AC4: a 401 after a lost answer does not say that the point did not count', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('network')).mockResolvedValueOnce(answer(401, { code: 'UNAUTHORIZED' }));
    renderScreen(match());
    fireEvent.click(await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ }));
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
    const panel = await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ });
    fireEvent.click(panel);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(31_000);
    });
    expect(screen.getByText('score.call_desk')).toBeTruthy();
    expect(fetchMock.mock.calls.length).toBeGreaterThan(2);
    expect(new Set(fetchMock.mock.calls.map((c) => requestId(c))).size).toBe(1);
  });
});

// SCO-008 AC1: the Undo button, its one sender, the reply and every refusal.
const undoOk = (seq: number, points: [number, number], extra: Record<string, unknown> = {}) =>
  answer(200, { undo: { seq, version: 3, currentSet: 1, points, sets: [0, 0], server: 'A', reopened: false, setFinished: false, matchWon: false, ...extra } });
const undoBody = (call: unknown[]) => JSON.parse((call[1] as { body: string }).body) as { seq: number; version: number; deviceId: string };
const refusedMatch = { version: 3, bestOf: 3, live: { currentSet: 1, pointsA: 3, pointsB: 2, lastTapSeq: 5 }, games: [] };
const undoButton = () => screen.getByRole('button', { name: 'score.undo' }) as HTMLButtonElement;

describe('SCO-008 AC1: Undo steps back through the same sequence and sender as the taps', () => {
  it('SCO-008 AC1: Undo sends one request with the next seq and the version on screen, then shows the server\'s score and says the step was taken back', async () => {
    fetchMock.mockResolvedValueOnce(undoOk(6, [2, 2]));
    renderScreen(match());
    await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ });
    fireEvent.click(undoButton());
    expect(await screen.findByText('score.undo_done')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('score.undo_done');
    expect(fetchMock.mock.calls[0][0]).toBe('/api/referee/matches/m1/undo');
    expect(undoBody(fetchMock.mock.calls[0])).toMatchObject({ seq: 6, version: 3 });
    expect((screen.getByRole('button', { name: /panel_label.*Jozef Horváth/ }) as HTMLButtonElement).textContent).toContain('2');
  });

  it('SCO-008 AC1: while a tap waits, Undo is off; while an undo is out, the panels and Undo are off and the screen says it waits', async () => {
    fetchMock.mockReturnValue(new Promise(() => undefined));
    renderScreen(match());
    const panel = await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ });
    fireEvent.click(panel);
    expect(undoButton().disabled).toBe(true);
    // The tap's answer never comes; a fresh screen shows the undo rule on its own. The waiting tap is stored on this
    // device (SCO-013 AC1), so the store is cleared too: the second screen starts with no tap waiting.
    cleanup();
    localStorage.clear();
    fetchMock.mockReset();
    fetchMock.mockReturnValue(new Promise(() => undefined));
    renderScreen(match());
    fireEvent.click(await screen.findByRole('button', { name: 'score.undo' }));
    expect(await screen.findByText('score.undo_waiting')).toBeTruthy();
    expect(undoButton().disabled).toBe(true);
    expect((screen.getByRole('button', { name: /panel_label.*Jozef Horváth/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('LIV-003 AC3, SCO-008 AC1: a lost undo answer is sent again with the same request id and seq, and counted once', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('network')).mockResolvedValueOnce(undoOk(6, [2, 2]));
    renderScreen(match());
    fireEvent.click(await screen.findByRole('button', { name: 'score.undo' }));
    expect(await screen.findByText('score.undo_done', undefined, { timeout: 3000 })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(requestId(fetchMock.mock.calls[0])).toBe(requestId(fetchMock.mock.calls[1]));
    expect(undoBody(fetchMock.mock.calls[1]).seq).toBe(6);
    // The retry carries the version the screen was showing, not a newer one.
    expect(undoBody(fetchMock.mock.calls[1]).version).toBe(undoBody(fetchMock.mock.calls[0]).version);
  });

  it('SCO-008 AC1: a tap after "Posledný krok bol vrátený." clears that notice, so the score is not described twice', async () => {
    fetchMock.mockResolvedValueOnce(undoOk(6, [2, 2])).mockReturnValueOnce(new Promise(() => undefined));
    renderScreen(match());
    fireEvent.click(await screen.findByRole('button', { name: 'score.undo' }));
    expect(await screen.findByText('score.undo_done')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /panel_label.*Jozef Horváth/ }));
    await waitFor(() => expect(screen.queryByText('score.undo_done')).toBeNull());
    expect(fetchMock.mock.calls[1][0]).toBe('/api/referee/matches/m1/tap');
  });

  it('SCO-008 AC1: an undo that reopens a confirmed set shows the set again with the raised version; the next tap carries that version', async () => {
    fetchMock
      .mockResolvedValueOnce(undoOk(13, [10, 9], { version: 4, currentSet: 1, sets: [0, 0], reopened: true }))
      .mockResolvedValueOnce(tapOk(14, [11, 9], { version: 4 }));
    renderScreen(match({ score: { currentSet: 2, pointsA: 0, pointsB: 0, setsA: 1, setsB: 0, lastTapSeq: 12 } }));
    fireEvent.click(await screen.findByRole('button', { name: 'score.undo' }));
    expect(await screen.findByRole('button', { name: 'score.panel_label{"name":"Jozef Horváth","sets":0,"points":10}' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /panel_label.*Jozef Horváth/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.calls[1][0]).toBe('/api/referee/matches/m1/tap');
    expect(tapBody(fetchMock.mock.calls[1])).toMatchObject({ seq: 14, version: 4 });
  });

  it.each([
    ['NOTHING_TO_UNDO', 'score.undo_nothing', true],
    ['ORDER_UNKNOWN', 'score.undo_order_unknown', true],
    ['STALE_VERSION', 'score.undo_stale', true],
    ['CONFLICT', 'score.undo_conflict', true],
    ['OTHER', 'score.undo_failed', true],
    ['INVALID_STATE', 'score.undo_invalid', false],
    ['MATCH_LOCKED', 'score.locked', false],
  ])('SCO-008 AC1: a %s answer on Undo is said in its own words; the screen %s', async (code, text, carriesOn) => {
    fetchMock.mockResolvedValueOnce(answer(409, { code, match: refusedMatch }));
    renderScreen(match());
    fireEvent.click(await screen.findByRole('button', { name: 'score.undo' }));
    expect((await screen.findAllByText(text)).length).toBeGreaterThan(0);
    // The stop text and the notice are both alerts for the stops; the notice of a refusal is one of them.
    expect(screen.getAllByRole('alert').some((alert) => alert.textContent?.includes(text))).toBe(true);
    expect(screen.queryByText('score.undo_done')).toBeNull();
    if (carriesOn) {
      // The refused undo holds until a list fetched after it has arrived; then Undo is on again (not stuck).
      await waitFor(() => expect(undoButton().disabled).toBe(false));
    } else {
      expect((screen.getByRole('button', { name: /panel_label.*Jozef Horváth/ }) as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it('SCO-005 AC4: a 401 on Undo shows the session notice, and the PIN page only after "Rozumiem"', async () => {
    fetchMock.mockResolvedValueOnce(answer(401, { code: 'UNAUTHORIZED' }));
    renderScreen(match());
    fireEvent.click(await screen.findByRole('button', { name: 'score.undo' }));
    expect(await screen.findByText('score.notice_session')).toBeTruthy();
    expect(mockNavigate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'score.notice_ok' }));
    expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/referee/pin', params: { tournamentId: '' }, replace: true });
  });

  it('SCO-005 AC4: a 404 on Undo says the match is no longer in the list', async () => {
    fetchMock.mockResolvedValueOnce(answer(404, { code: 'NOT_FOUND' }));
    renderScreen(match());
    fireEvent.click(await screen.findByRole('button', { name: 'score.undo' }));
    expect((await screen.findAllByText('score.notice_not_found')).length).toBeGreaterThan(0);
  });

  it('LIV-003 AC3, SCO-008 AC1: a lost undo answer followed by CONFLICT says it cannot tell whether the step was taken back', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('network')).mockResolvedValueOnce(answer(409, { code: 'CONFLICT', match: refusedMatch }));
    renderScreen(match());
    fireEvent.click(await screen.findByRole('button', { name: 'score.undo' }));
    expect(await screen.findByText('score.undo_unknown', undefined, { timeout: 3000 })).toBeTruthy();
    expect(screen.queryByText('score.undo_conflict')).toBeNull();
  });

  it('SCO-008 AC1: Undo stays on when the set is finished or the match is won, before and after the set was confirmed', async () => {
    renderScreen(match({ score: { currentSet: 1, pointsA: 11, pointsB: 0, setsA: 0, setsB: 0, lastTapSeq: 20 } }));
    await screen.findByText('score.set_finished');
    expect(undoButton().disabled).toBe(false);
  });

  it('SCO-008 AC1: Undo stays on when the match is won', async () => {
    renderScreen(match({ score: { currentSet: 2, pointsA: 11, pointsB: 4, setsA: 1, setsB: 0, lastTapSeq: 20 } }));
    expect(await screen.findByText('score.match_won')).toBeTruthy();
    expect(undoButton().disabled).toBe(false);
  });

  it('SCO-008 AC1, SCO-005 AC4: leaving with an undo waiting asks first, and says the undo is not confirmed yet', async () => {
    fetchMock.mockReturnValue(new Promise(() => undefined));
    mockBlocker.status = 'idle';
    mockBlocker.reset = vi.fn();
    mockBlocker.proceed = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mockGet.mockResolvedValue({ json: async () => ({ tables: [{ id: 't1', label: '1', status: 'in_play', matches: [match()] }], rest: [] }) });
    const live = makeLiveClient(client);
    // A new element each time: React skips a re-render of the same element object.
    const tree = () => (
      <QueryClientProvider client={client}>
        <LiveProvider client={live.client}><ScoringScreen matchId="m1" /></LiveProvider>
      </QueryClientProvider>
    );
    const view = render(tree());
    fireEvent.click(await screen.findByRole('button', { name: 'score.undo' }));
    expect(await screen.findByText('score.undo_waiting')).toBeTruthy();
    // The router asks to leave while the undo is out: the question names the undo.
    mockBlocker.status = 'blocked';
    view.rerender(tree());
    expect(await screen.findByText('score.leave_title')).toBeTruthy();
    expect(screen.getByText('score.leave_undo')).toBeTruthy();
    // No tap waits: the tap line of the question is not shown.
    expect(screen.queryByText('score.leave_text')).toBeNull();
  });
});

describe('SCO-005 AC4: the leave question closes with Escape, keeps Tab inside and gives focus back', () => {
  it('SCO-005 AC4: Escape keeps the screen (the same as Zostať), and Tab and Shift+Tab stay inside the question', async () => {
    fetchMock.mockReturnValue(new Promise(() => undefined));
    mockBlocker.status = 'blocked';
    mockBlocker.reset = vi.fn();
    mockBlocker.proceed = vi.fn();
    renderScreen(match());
    const stay = await screen.findByRole('button', { name: 'score.stay' });
    const leave = screen.getByRole('button', { name: 'score.leave' });
    leave.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(stay);
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(leave);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(mockBlocker.reset).toHaveBeenCalled();
    expect(mockBlocker.proceed).not.toHaveBeenCalled();
  });

  it('SCO-005 AC4: when the question closes, focus goes back to the control that had it', async () => {
    fetchMock.mockReturnValue(new Promise(() => undefined));
    const opener = document.createElement('button');
    opener.textContent = 'opener';
    document.body.appendChild(opener);
    opener.focus();
    mockBlocker.status = 'blocked';
    mockBlocker.reset = vi.fn();
    mockBlocker.proceed = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mockGet.mockResolvedValue({ json: async () => ({ tables: [{ id: 't1', label: '1', status: 'in_play', matches: [match()] }], rest: [] }) });
    const live = makeLiveClient(client);
    // A new element each time: React skips a re-render of the same element object.
    const tree = () => (
      <QueryClientProvider client={client}>
        <LiveProvider client={live.client}><ScoringScreen matchId="m1" /></LiveProvider>
      </QueryClientProvider>
    );
    const view = render(tree());
    expect(await screen.findByText('score.leave_title')).toBeTruthy();
    mockBlocker.status = 'idle';
    view.rerender(tree());
    expect(screen.queryByText('score.leave_title')).toBeNull();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
});

describe('LIV-003 AC3, SCO-008 AC1: the 30 s hint for an undo asks to call the desk, and the undo is sent again', () => {
  it('SCO-008 AC1: after 30 s without an answer to Undo the screen asks to call the desk (undo text), and keeps sending the same request', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fetchMock.mockRejectedValue(new TypeError('network'));
    renderScreen(match());
    fireEvent.click(await screen.findByRole('button', { name: 'score.undo' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(31_000);
    });
    expect(screen.getByText('score.undo_call_desk')).toBeTruthy();
    expect(screen.queryByText('score.call_desk')).toBeNull();
    expect(fetchMock.mock.calls.length).toBeGreaterThan(2);
    expect(new Set(fetchMock.mock.calls.map((c) => requestId(c))).size).toBe(1);
    expect(new Set(fetchMock.mock.calls.map((c) => undoBody(c).seq)).size).toBe(1);
  });
});
