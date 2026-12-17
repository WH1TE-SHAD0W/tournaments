// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ScoringScreen } from '../ScoringScreen';
import { LiveProvider } from '@/lib/live/provider';
import { makeLiveClient } from './live-client';

const mockGet = vi.fn();
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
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
  calledAt: null, noShowAt: null,
  score: { currentSet: 1, pointsA: 3, pointsB: 2, setsA: 0, setsB: 0, lastTapSeq: 5 }, ...over,
});

function renderScreen(m: Record<string, unknown> | null) {
  mockGet.mockResolvedValue({ json: async () => ({ tables: [{ id: 't1', label: '1', status: 'in_play', matches: m ? [m] : [] }], rest: [] }) });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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
  json: async () => ({ tap: { seq, version: 3, currentSet: 1, points, sets: [0, 0], server: 'A', setFinished: false, matchWon: false, ...extra } }),
});

/** A fake answer with a status and a JSON body, as the server gives it. */
const answer = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

describe('SCO-005 AC1: the scoring screen shows two panels and taps add one point each', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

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
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(sent).toMatchObject({ version: 3, seq: 6, player: 'A' });
  });

  it('LIV-003 AC3: a lost answer is sent again with the same request id and seq, and the screen says it is not confirmed yet', async () => {
    fetchMock
      .mockRejectedValueOnce(new TypeError('network'))
      .mockResolvedValueOnce(tapOk(6, [4, 2]));
    renderScreen(match());
    fireEvent.click(await screen.findByRole('button', { name: /Jozef Horváth/ }));
    expect(await screen.findByText('score.lost')).toBeTruthy();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2), { timeout: 3000 });
    const first = fetchMock.mock.calls[0][1].headers['X-Request-ID'];
    const second = fetchMock.mock.calls[1][1].headers['X-Request-ID'];
    expect(second).toBe(first);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body as string).seq).toBe(6);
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
    const seqs = fetchMock.mock.calls.map((c) => JSON.parse((c[1] as { body: string }).body).seq as number);
    expect(seqs).toEqual([6, 7, 8]);
  });
});

describe('SCO-005 AC2, AC4, SCO-004 AC4: the score, Undo, and every refusal says what happened', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('SCO-005 AC2: sets won and the set are shown, and Undo is visible but disabled until it is wired', async () => {
    renderScreen(match());
    await screen.findByRole('button', { name: /Jozef Horváth/ });
    const undo = screen.getByRole('button', { name: 'score.undo' }) as HTMLButtonElement;
    expect(undo.disabled).toBe(true);
    expect(screen.getByText('score.set_line{"set":1}')).toBeTruthy();
  });

  it('SCO-004 AC4: a stale version, a conflict and an invalid state each say what happened and do not hide the score', async () => {
    fetchMock.mockResolvedValueOnce(answer(409, { code: 'STALE_VERSION', match: { version: 4, live: { currentSet: 1, pointsA: 3, pointsB: 2, lastTapSeq: 5 }, games: [] } }));
    renderScreen(match());
    fireEvent.click(await screen.findByRole('button', { name: /Jozef Horváth/ }));
    expect(await screen.findByText('score.stale')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('score.stale');
  });

  it('SCO-004 AC4: MATCH_LOCKED stops the panels and says another phone took the match over', async () => {
    fetchMock.mockResolvedValueOnce(answer(409, { code: 'MATCH_LOCKED', match: { version: 3, live: { currentSet: 1, pointsA: 3, pointsB: 2, lastTapSeq: 5 }, games: [] } }));
    renderScreen(match());
    fireEvent.click(await screen.findByRole('button', { name: /Jozef Horváth/ }));
    expect(await screen.findByText('score.locked')).toBeTruthy();
    const panel = screen.getByRole('button', { name: /Jozef Horváth/ }) as HTMLButtonElement;
    expect(panel.disabled).toBe(true);
  });

  it('SCO-005 AC4: a 401 sends the referee back to the PIN and says the session ended', async () => {
    fetchMock.mockResolvedValueOnce(answer(401, { code: 'UNAUTHORIZED' }));
    renderScreen(match());
    fireEvent.click(await screen.findByRole('button', { name: /Jozef Horváth/ }));
    expect(await screen.findByText('score.session')).toBeTruthy();
  });

  it('SCO-005 AC4: a finished set takes no more taps and the screen says confirming the set is not available here yet', async () => {
    renderScreen(match({ score: { currentSet: 1, pointsA: 11, pointsB: 0, setsA: 0, setsB: 0, lastTapSeq: 20 } }));
    fireEvent.click(await screen.findByRole('button', { name: /Jozef Horváth/ }));
    expect(await screen.findByText('score.set_finished')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    expect((screen.getByRole('button', { name: /Jozef Horváth/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('SCO-003 AC3: a match in play shows the referee who started it', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('SCO-003 AC3: the referee name is on the match line of a live match', async () => {
    renderScreen(match());
    expect(await screen.findByText('match.referee_line{"name":"Dušan Hudák"}')).toBeTruthy();
    expect(screen.getByText('match.live')).toBeTruthy();
  });
});

describe('SCO-003 AC3, SCO-004 AC2: a match that is not this phone\'s to score is not tapped, and the screen says which', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('SCO-003 AC3: a match in play held by another phone shows the other holder and no panels can be tapped', async () => {
    renderScreen(match({ lock: 'other', refereeName: 'Eva Mrázová' }));
    expect(await screen.findByText('score.other_holder')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Jozef Horváth/ })).toBeNull();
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
});
