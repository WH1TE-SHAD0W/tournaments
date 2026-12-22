// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import { act, cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ScoringScreen } from '../ScoringScreen';
import { LiveProvider } from '@/lib/live/provider';
import { makeLiveClient } from './live-client';
import { peekStoredResult, clearStoredResult } from '../finish-notice';
import { refereeMatchesKey } from '../matches-query';

// SCO-007 items 1 and 3 on the scoring screen: the question for a stored won match opens by itself on a reload, Cancel
// keeps the match open, Confirm sends the finish with the same sender as the set (one request id on a retry), a stored
// finish goes back to the list with its notice, and a refusal says what the server's state shows. Fetch is faked here;
// the real server is covered by finish-match-real-server.test.tsx.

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

/** A live match of the phone's own, with 2:0 in sets (the deciding set 11:9 is on the live row). */
const match = (over: Record<string, unknown> = {}) => ({
  id: 'm1', version: 4, status: 'in_play', stage: 'group', round: 1, queuePosition: 0, divisionName: 'Muži 18-35', groupName: 'Skupina A',
  playerA: { id: 'a', name: 'Jozef Horváth' }, playerB: { id: 'b', name: 'Mária Kováčová' }, refereeName: 'Dušan Hudák', lock: 'own',
  calledAt: null, noShowAt: null, bestOf: 3,
  // SCO-007 AC1: the finished sets of the list, the deciding one included (the sets count is counted from them).
  score: {
    currentSet: 2,
    pointsA: 11,
    pointsB: 9,
    setsA: 2,
    setsB: 0,
    lastTapSeq: 22,
    games: [
      { index: 1, pointsA: 11, pointsB: 5 },
      { index: 2, pointsA: 11, pointsB: 9 },
    ],
  }, ...over,
});

let rerenderScreen: () => void = () => undefined;
let lastClient: QueryClient | null = null;
function renderScreen(m: Record<string, unknown> | null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  lastClient = client;
  mockGet.mockResolvedValue({ json: async () => ({ tables: [{ id: 't1', label: '1', status: 'in_play', matches: m ? [m] : [] }], rest: [] }) });
  const live = makeLiveClient(client);
  const tree = () => (
    <QueryClientProvider client={client}>
      <LiveProvider client={live.client}><ScoringScreen matchId="m1" /></LiveProvider>
    </QueryClientProvider>
  );
  const view = render(tree());
  rerenderScreen = () => view.rerender(tree());
  return view;
}

const answer = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, headers: new Headers(), json: async () => body });
const finishOk = () =>
  answer(200, {
    finish: { seq: 23, version: 5, status: 'completed', winner: 'A', sets: [2, 0], games: [{ index: 1, pointsA: 11, pointsB: 9 }, { index: 2, pointsA: 11, pointsB: 7 }] },
  });
const requestId = (call: unknown[]) => (call[1] as { headers: Record<string, string> }).headers['X-Request-ID'];
const bodyOf = (call: unknown[]) => JSON.parse((call[1] as { body: string }).body) as Record<string, unknown>;

const finishDialog = () => screen.queryByRole('dialog', { name: 'score.finish_title' });
const confirmButton = () => screen.getByRole('button', { name: 'score.finish_confirm' }) as HTMLButtonElement;
const cancelButton = () => screen.getByRole('button', { name: 'score.finish_cancel' }) as HTMLButtonElement;

beforeEach(() => {
  fetchMock.mockReset();
  mockGet.mockReset();
  mockNavigate.mockReset();
  mockBlocker.status = 'idle';
  mockBlocker.reset = vi.fn(() => {
    mockBlocker.status = 'idle';
  });
  clearStoredResult();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  vi.unstubAllGlobals();
});

describe('SCO-007 AC1: the question asks the result of a stored won match', () => {
  it('SCO-007 AC1: a reload with a won match opens the question by itself, with both names, the sets and the deciding set; no set question', async () => {
    renderScreen(match());
    const dialog = await screen.findByRole('dialog', { name: 'score.finish_title' });
    expect(dialog.getAttribute('aria-describedby')).toContain('ref-finish-match-score');
    expect(screen.getByText('score.finish_sets{"a":2,"b":0}')).toBeTruthy();
    expect(screen.getByText('score.finish_set_points{"set":1,"a":11,"b":5}')).toBeTruthy();
    expect(screen.getByText('score.finish_set_points{"set":2,"a":11,"b":9}')).toBeTruthy();
    // The names are in the dialog's score block (the panels of the screen show them too, so the dialog is searched).
    expect(within(dialog).getByText('Jozef Horváth')).toBeTruthy();
    expect(within(dialog).getByText('Mária Kováčová')).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'score.confirm_title' })).toBeNull();
  });

  it('SCO-007 AC1: Cancel keeps the match open and the question stays closed on a re-render; the visible button brings it back', async () => {
    renderScreen(match());
    await screen.findByRole('dialog', { name: 'score.finish_title' });
    await waitFor(() => expect(cancelButton()).toBeTruthy());
    fireEvent.click(cancelButton());
    expect(finishDialog()).toBeNull();
    rerenderScreen();
    expect(finishDialog()).toBeNull();
    expect(screen.getByText('score.match_won')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'score.finish_open' }));
    expect(await screen.findByRole('dialog', { name: 'score.finish_title' })).toBeTruthy();
  });

  it('SCO-007 AC1: focus starts on "Pokračovať v zápase"; Escape closes the question and focus goes back to Undo', async () => {
    renderScreen(match());
    await screen.findByRole('dialog', { name: 'score.finish_title' });
    expect(document.activeElement).toBe(cancelButton());
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(finishDialog()).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'score.undo' }));
  });
});

describe('SCO-007 AC3: Confirm stores the result and goes back to the list; refusals say what is true', () => {
  it('SCO-007 AC3: Confirm sends the finish with the next sequence number and the version the referee sees, then goes back to the list with the notice', async () => {
    fetchMock.mockResolvedValueOnce(finishOk());
    renderScreen(match());
    await screen.findByRole('dialog', { name: 'score.finish_title' });
    await waitFor(() => expect(confirmButton().disabled).toBe(false));
    fireEvent.click(confirmButton());
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/referee', params: { tournamentId: '' }, ignoreBlocker: true }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/referee/matches/m1/finish');
    expect(bodyOf(fetchMock.mock.calls[0])).toMatchObject({ version: 4, seq: 23 });
    expect(requestId(fetchMock.mock.calls[0])).toMatch(/\S/);
    expect(init.method).toBe('POST');
    expect(finishDialog()).toBeNull();
    expect(peekStoredResult()).toBe(true);
  });

  it('SCO-007 AC3: a lost answer is sent again with the same request id and the match is stored', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('network')).mockResolvedValueOnce(finishOk());
    renderScreen(match());
    await screen.findByRole('dialog', { name: 'score.finish_title' });
    await waitFor(() => expect(confirmButton().disabled).toBe(false));
    fireEvent.click(confirmButton());
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/referee', params: { tournamentId: '' }, ignoreBlocker: true }), { timeout: 5000 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(requestId(fetchMock.mock.calls[1])).toBe(requestId(fetchMock.mock.calls[0]));
  });

  it('SCO-007 AC3: a refusal with a state that does not show the match completed says the result is not stored; the question closes and does not come back by itself', async () => {
    fetchMock.mockResolvedValueOnce(
      answer(409, { code: 'STALE_VERSION', match: { id: 'm1', version: 5, status: 'in_play', bestOf: 3, live: null, games: [] } }),
    );
    renderScreen(match());
    await screen.findByRole('dialog', { name: 'score.finish_title' });
    await waitFor(() => expect(confirmButton().disabled).toBe(false));
    fireEvent.click(confirmButton());
    expect(await screen.findByText('score.finish_stale', { selector: '[role="alert"] p' })).toBeTruthy();
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(finishDialog()).toBeNull();
    expect(peekStoredResult()).toBe(false);
  });

  it('SCO-007 AC3: a refusal whose state shows the match completed says the result is stored and goes back to the list', async () => {
    fetchMock.mockResolvedValueOnce(
      answer(409, {
        code: 'INVALID_STATE',
        match: {
          id: 'm1',
          version: 5,
          status: 'completed',
          bestOf: 3,
          live: null,
          games: [
            { index: 1, pointsA: 11, pointsB: 5 },
            { index: 2, pointsA: 11, pointsB: 9 },
          ],
        },
      }),
    );
    renderScreen(match());
    await screen.findByRole('dialog', { name: 'score.finish_title' });
    await waitFor(() => expect(confirmButton().disabled).toBe(false));
    fireEvent.click(confirmButton());
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/referee', params: { tournamentId: '' }, ignoreBlocker: true }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('SCO-007 AC3: the list drops the match while the finish answer is out: the question stays with its names, and the answer then stores it and leaves for the list', async () => {
    let release: (value: unknown) => void = () => undefined;
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
    renderScreen(match());
    await screen.findByRole('dialog', { name: 'score.finish_title' });
    await waitFor(() => expect(confirmButton().disabled).toBe(false));
    fireEvent.click(confirmButton());
    await waitFor(() => expect(confirmButton().disabled).toBe(true));
    // The live list is read again and the match is no longer in it (the server stored it).
    mockGet.mockResolvedValue({ json: async () => ({ tables: [{ id: 't1', label: '1', status: 'free', matches: [] }], rest: [] }) });
    await act(async () => {
      await lastClient?.invalidateQueries({ queryKey: refereeMatchesKey });
    });
    expect(screen.queryByText('score.not_found')).toBeNull();
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(within(finishDialog() as HTMLElement).getByText('Jozef Horváth')).toBeTruthy();
    await act(async () => {
      release(finishOk());
    });
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/referee', params: { tournamentId: '' }, ignoreBlocker: true }));
    expect(screen.queryByText('score.not_found')).toBeNull();
  });

  it('SCO-007 AC3: while the answer is missing for 30 s the dialog says to call the desk, inside the dialog, and its buttons are off', async () => {
    // The answer never comes: the request waits until the screen's own timeout aborts it, then it is sent again.
    fetchMock.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new TypeError('aborted')));
        }),
    );
    renderScreen(match());
    await screen.findByRole('dialog', { name: 'score.finish_title' });
    await waitFor(() => expect(confirmButton().disabled).toBe(false));
    vi.useFakeTimers();
    fireEvent.click(confirmButton());
    // Async advance: a rejected (aborted) request is answered in a microtask between the timers, as in the browser.
    for (let i = 0; i < 60; i += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
    }
    expect(fetchMock.mock.calls.length).toBeGreaterThan(1);
    const dialog = finishDialog();
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain('score.finish_call_desk');
    expect(confirmButton().disabled).toBe(true);
    expect(cancelButton().disabled).toBe(true);
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});
