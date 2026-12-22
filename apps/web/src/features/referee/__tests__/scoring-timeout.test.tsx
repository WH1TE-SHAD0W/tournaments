// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import { act, cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ScoringScreen } from '../ScoringScreen';
import { LiveProvider } from '@/lib/live/provider';
import { makeLiveClient } from './live-client';

// SCO-009 AC1, AC2 on the scoring screen: while a timeout choice is unresolved the screen is frozen (no tap, no Undo, no
// Retirement), a cancel with no answer followed by the countdown's expiry leaves a clean state with the right sequence
// number. Fetch and the list are faked; the real server is covered by the server's own tests.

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

/** The list as the server gives it; `lastTapSeq` is what the server holds now. */
function listWith(m: Record<string, unknown>) {
  return { json: async () => ({ serverTime: new Date().toISOString(), tables: [{ id: 't1', label: '1', status: 'in_play', matches: [m] }], rest: [] }) };
}

function renderScreen(m: Record<string, unknown>) {
  mockGet.mockResolvedValue(listWith(m));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const live = makeLiveClient(client);
  return render(
    <QueryClientProvider client={client}>
      <LiveProvider client={live.client}><ScoringScreen matchId="m1" /></LiveProvider>
    </QueryClientProvider>,
  );
}

// SCO-009 item 1 (#1236): the left player (A, Jozef Horváth) takes the timeout; every timeout view names that player.
const namedA = (key: string) => `${key}${JSON.stringify({ name: 'Jozef Horváth' })}`;

/** A fake answer with a status and a JSON body, as the server gives it. */
const answer = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, headers: new Headers(), json: async () => body });
const timeoutCalls = () => fetchMock.mock.calls.filter((c) => String(c[0]).includes('/timeout/'));
const tapCalls = () => fetchMock.mock.calls.filter((c) => String(c[0]).endsWith('/tap'));
/** SCO-009 item 1: the left player's timeout button, then the confirmation that names the player. */
async function startTimeout() {
  fireEvent.click(screen.getAllByRole('button', { name: /^control\.timeout_label/ })[0]);
  fireEvent.click(await screen.findByRole('button', { name: /control.timeout_confirm/ }));
}

const seqOf = (call: unknown[]) => (JSON.parse((call[1] as { body: string }).body) as { seq: number }).seq;
const panelA = () => screen.getByRole('button', { name: /panel_label.*Jozef Horváth/ }) as HTMLButtonElement;
const retireButton = () => screen.getByRole('button', { name: 'retire.open' }) as HTMLButtonElement;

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

describe('SCO-009 AC1, AC2: a timeout choice without an answer freezes the screen until it is resolved', () => {
  it('SCO-009 AC1: a start with no answer freezes the panels, Undo and Retirement; a tap is not sent until the start is resolved; the retry then takes the next seq', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('network'));
    fetchMock.mockResolvedValueOnce(answer(200, { timeout: { seq: 6, timeoutEndsAt: new Date(Date.now() + 60_000).toISOString() } }));
    fetchMock.mockResolvedValueOnce(answer(200, { tap: { seq: 7, version: 3, currentSet: 1, points: [4, 2], sets: [0, 0], server: 'A', setFinished: false, matchWon: false } }));
    renderScreen(match());
    await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ });

    await startTimeout();
    expect(await screen.findByText('timeout.no_answer')).toBeTruthy();
    expect(screen.getByText(namedA('timeout.unresolved_named'))).toBeTruthy();
    expect(panelA().disabled).toBe(true);
    expect(retireButton().disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'score.undo' }) as HTMLButtonElement).disabled).toBe(true);

    // A tap is blocked until the start is resolved: the panel does not send anything.
    fireEvent.click(panelA());
    expect(tapCalls()).toHaveLength(0);
    expect(timeoutCalls()).toHaveLength(1);

    // The retry keeps the choice (same seq and request id); its answer unfreezes the screen.
    fireEvent.click(screen.getByRole('button', { name: 'timeout.retry' }));
    await waitFor(() => expect(timeoutCalls()).toHaveLength(2));
    expect(seqOf(timeoutCalls()[0])).toBe(6);
    expect(seqOf(timeoutCalls()[1])).toBe(6);
    await waitFor(() => expect(panelA().disabled).toBe(false));

    // The next tap takes the seq after the timeout's.
    fireEvent.click(panelA());
    await waitFor(() => expect(tapCalls()).toHaveLength(1));
    expect(seqOf(tapCalls()[0])).toBe(7);
  });

  it('SCO-009 AC2: a cancel with no answer, then the countdown runs out: the state is clean, nothing is pending, and the next tap takes the server\'s seq', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const endsAt = new Date(Date.now() + 60_000).toISOString();
    fetchMock.mockResolvedValueOnce(answer(200, { timeout: { seq: 6, timeoutEndsAt: endsAt } }));
    fetchMock.mockRejectedValueOnce(new TypeError('network'));
    fetchMock.mockResolvedValueOnce(answer(200, { tap: { seq: 8, version: 3, currentSet: 1, points: [4, 2], sets: [0, 0], server: 'A', setFinished: false, matchWon: false } }));
    renderScreen(match());
    await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ });

    await startTimeout();
    await screen.findByRole('dialog', { name: namedA('timeout.title_named') });
    // The server applied the cancel (seq 7) before its answer was lost: the list shows that seq when it is read again.
    mockGet.mockResolvedValue(listWith(match({ score: { currentSet: 1, pointsA: 3, pointsB: 2, setsA: 0, setsB: 0, lastTapSeq: 7 } })));
    fireEvent.click(await screen.findByRole('button', { name: namedA('timeout.cancel_named') }));
    expect(await screen.findByText('timeout.no_answer')).toBeTruthy();
    expect(seqOf(timeoutCalls()[1])).toBe(7);

    // The countdown runs out: the screen returns to scoring, nothing is pending, the sequence is read from the server.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(61_000);
    });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: namedA('timeout.title_named') })).toBeNull());
    expect(screen.queryByText(/^timeout\.unresolved/)).toBeNull();
    expect(panelA().disabled).toBe(false);

    fireEvent.click(panelA());
    await waitFor(() => expect(tapCalls()).toHaveLength(1));
    expect(seqOf(tapCalls()[0])).toBe(8);
  });

  it('SCO-009 AC2: a second no-answer after the server has moved past the choice drops it and resyncs, so the stale seq is not resent', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('network'));
    fetchMock.mockRejectedValueOnce(new TypeError('network'));
    renderScreen(match());
    await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ });

    await startTimeout();
    // The server takes seq 6 (not ours) before the retries: the choice (seq 6) is stale.
    mockGet.mockResolvedValue(listWith(match({ score: { currentSet: 1, pointsA: 3, pointsB: 2, setsA: 0, setsB: 0, lastTapSeq: 6 } })));
    await screen.findByText('timeout.no_answer');
    fireEvent.click(screen.getByRole('button', { name: 'timeout.retry' }));
    expect(await screen.findByText(namedA('timeout.unsure_named'))).toBeTruthy();
    expect(timeoutCalls()).toHaveLength(2);
    expect(seqOf(timeoutCalls()[1])).toBe(6);
    expect(screen.queryByText(/^timeout\.unresolved/)).toBeNull();
    expect(panelA().disabled).toBe(false);
    expect(screen.queryByRole('button', { name: 'timeout.retry' })).toBeNull();
  });
});
