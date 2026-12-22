// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ScoringScreen } from '../ScoringScreen';
import { LiveProvider } from '@/lib/live/provider';
import { makeLiveClient } from './live-client';

// #1076 on the scoring screen (SCO-005 items 5 to 7, SCO-009 items 1, 4 and 5, SCO-016 items 1 to 4): the control row of
// each player, its confirmations, the serve ball and the bottom row. Fetch and the list are faked; the server has its own tests.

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

/** A fake answer with a status and a JSON body, as the server gives it. */
const answer = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, headers: new Headers(), json: async () => body });
const bodyOf = (call: unknown[]) => JSON.parse((call[1] as { body: string }).body) as Record<string, unknown>;
const cardCalls = () => fetchMock.mock.calls.filter((c) => String(c[0]).includes('/card'));
const rowOf = (name: string) => screen.getByRole('group', { name: `control.row_label${JSON.stringify({ name })}` });
const inRow = (name: string, label: string) =>
  Array.from(rowOf(name).querySelectorAll('button')).find((b) => (b.getAttribute('aria-label') ?? '').split('{')[0] === label) as HTMLButtonElement;
const CARDS_NONE = { A: { yellow: false, red: false }, B: { yellow: false, red: false } };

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
});

describe('SCO-005 items 5 to 7: the player cards, the serve ball and the bottom row', () => {
  it('SCO-005 AC5: each player card has its own control row: a timeout, then a yellow and a red card, outside the tap panel', async () => {
    renderScreen(match());
    await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ });
    for (const name of ['Jozef Horváth', 'Mária Kováčová']) {
      const labels = Array.from(rowOf(name).querySelectorAll('button')).map((b) => b.getAttribute('aria-label'));
      // SCO-009 AC1 (#1236): the timeout button's label names its player; the card labels stay as they were.
      expect(labels).toEqual([`control.timeout_label${JSON.stringify({ name })}`, 'control.yellow_label', 'control.red_label']);
      // The row is not inside the tap panel: a tap on it adds no point.
      expect(rowOf(name).closest('.ref-score-player')).toBeNull();
    }
    fireEvent.click(inRow('Jozef Horváth', 'control.yellow_label'));
    expect(fetchMock.mock.calls.filter((c) => String(c[0]).endsWith('/tap'))).toHaveLength(0);
  });

  it('SCO-005 AC6: the serve ball is filled on the server\'s card and empty on the other', async () => {
    renderScreen(match({ score: { currentSet: 1, pointsA: 0, pointsB: 0, setsA: 0, setsB: 0, lastTapSeq: 5, firstServer: 'A' } }));
    await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ });
    const ball = screen.getByTestId('serving');
    expect(ball.closest('button')?.getAttribute('aria-label')).toMatch(/Jozef Horváth/);
    expect(ball.className).toContain('ball-serving');
    const empty = document.querySelectorAll('.ref-panel-ball:not(.ball-serving)');
    expect(empty).toHaveLength(1);
    expect(empty[0].closest('button')?.getAttribute('aria-label')).toMatch(/Mária Kováčová/);
  });

  it('SCO-005 AC7: Undo is the large button; retirement and the issue flag sit side by side under it', async () => {
    renderScreen(match());
    await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ });
    expect(screen.getByRole('button', { name: 'score.undo' }).className).toContain('ref-undo-large');
    const row = screen.getByRole('button', { name: 'retire.open' }).parentElement!;
    expect(row.className).toContain('ref-score-bottom-row');
    expect(Array.from(row.querySelectorAll('button')).map((b) => b.textContent)).toEqual(['retire.open', 'issue.open']);
  });
});

describe('SCO-009 items 1, 4 and 5: one timeout per player, with confirmations', () => {
  it('SCO-009 AC1: the timeout asks a confirmation naming the player, then starts with that player\'s side', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { timeout: { seq: 6, timeoutEndsAt: new Date(Date.now() + 60_000).toISOString(), timeoutUsed: { A: false, B: true } } }));
    renderScreen(match());
    await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ });
    fireEvent.click(inRow('Mária Kováčová', 'control.timeout_label'));
    const dialog = await screen.findByRole('dialog', { name: 'control.timeout_title' });
    expect(dialog.textContent).toContain('Mária Kováčová');
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /control.timeout_confirm/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/timeout\/start$/);
    expect(bodyOf(fetchMock.mock.calls[0])).toMatchObject({ version: 3, seq: 6, player: 'B' });
  });

  it('SCO-009 AC1: cancelling the confirmation sends nothing', async () => {
    renderScreen(match());
    await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ });
    fireEvent.click(inRow('Jozef Horváth', 'control.timeout_label'));
    fireEvent.click(await screen.findByRole('button', { name: 'control.cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('SCO-009 AC4: a used timeout is greyed (pressed) on that player\'s card only', async () => {
    renderScreen(match({ score: { currentSet: 1, pointsA: 3, pointsB: 2, setsA: 0, setsB: 0, lastTapSeq: 5, timeoutUsed: { A: true, B: false } } }));
    await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ });
    const used = inRow('Jozef Horváth', 'control.timeout_used_label');
    expect(used.className).toContain('control-used');
    expect(used.getAttribute('aria-pressed')).toBe('true');
    expect(inRow('Mária Kováčová', 'control.timeout_label').className).not.toContain('control-used');
  });

  it('SCO-009 AC5: a tap on a used timeout asks to take it back, and the confirmation sends the take-back for that player', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { timeout: { seq: 6, timeoutEndsAt: null, timeoutUsed: { A: false, B: false } } }));
    renderScreen(match({ score: { currentSet: 1, pointsA: 3, pointsB: 2, setsA: 0, setsB: 0, lastTapSeq: 5, timeoutUsed: { A: true, B: false } } }));
    await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ });
    fireEvent.click(inRow('Jozef Horváth', 'control.timeout_used_label'));
    await screen.findByRole('dialog', { name: 'control.timeout_remove_title' });
    fireEvent.click(screen.getByRole('button', { name: /control.timeout_remove_confirm/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/timeout\/remove$/);
    expect(bodyOf(fetchMock.mock.calls[0])).toMatchObject({ seq: 6, player: 'A' });
    await waitFor(() => expect(inRow('Jozef Horváth', 'control.timeout_label').className).not.toContain('control-used'));
  });
});

describe('SCO-016 items 1 to 5: cards on the phone', () => {
  it('SCO-016 AC1 & AC2: a yellow card asks a confirmation naming the player; once given it shows in colour, and no point changes', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { card: { seq: 6, version: 3, status: 'in_play', cards: { ...CARDS_NONE, A: { yellow: true, red: false } } } }));
    renderScreen(match());
    await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ });
    const yellow = inRow('Jozef Horváth', 'control.yellow_label');
    expect(yellow.className).not.toContain('card-given');
    fireEvent.click(yellow);
    const dialog = await screen.findByRole('dialog', { name: 'control.yellow_title' });
    expect(dialog.textContent).toContain('Jozef Horváth');
    fireEvent.click(screen.getByRole('button', { name: /control.yellow_confirm/ }));
    await waitFor(() => expect(cardCalls()).toHaveLength(1));
    expect(String(cardCalls()[0][0])).toMatch(/\/card$/);
    expect(bodyOf(cardCalls()[0])).toMatchObject({ version: 3, seq: 6, player: 'A', color: 'yellow' });
    await waitFor(() => expect(inRow('Jozef Horváth', 'control.yellow_given_label').className).toContain('card-given'));
    expect(screen.getByRole('button', { name: /panel_label.*Jozef Horváth/ }).getAttribute('aria-label')).toContain('"points":3');
  });

  it.each(['control.timeout_label', 'control.yellow_label', 'control.red_label'])('SCO-002 AC4, REG-008 AC6: the question behind %s names the player with the nickname', async (label) => {
    renderScreen(match({ cards: CARDS_NONE, playerA: { id: 'a', name: 'Jozef Horváth', nickname: 'Jožko' } }));
    await screen.findByRole('group', { name: /Jozef Horváth/ });
    fireEvent.click(inRow('Jozef Horváth', label));
    expect((await screen.findByRole('dialog')).textContent).toContain('"name":"Jozef Horváth · Jožko"');
  });

  it('SCO-016 AC4: a given yellow card can be taken back after a confirmation', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { card: { seq: 6, version: 3, status: 'in_play', cards: CARDS_NONE } }));
    renderScreen(match({ score: { currentSet: 1, pointsA: 3, pointsB: 2, setsA: 0, setsB: 0, lastTapSeq: 5, cards: { ...CARDS_NONE, B: { yellow: true, red: false } } } }));
    await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ });
    fireEvent.click(inRow('Mária Kováčová', 'control.yellow_given_label'));
    await screen.findByRole('dialog', { name: 'control.yellow_remove_title' });
    fireEvent.click(screen.getByRole('button', { name: /control.yellow_remove_confirm/ }));
    await waitFor(() => expect(cardCalls()).toHaveLength(1));
    expect(String(cardCalls()[0][0])).toMatch(/\/card\/remove$/);
    expect(bodyOf(cardCalls()[0])).toMatchObject({ player: 'B' });
    await waitFor(() => expect(inRow('Mária Kováčová', 'control.yellow_label').className).not.toContain('card-given'));
  });

  it('SCO-016 AC3: a red card\'s confirmation says the match ends and who wins; the answer returns to the list', async () => {
    fetchMock.mockResolvedValueOnce(answer(200, { card: { seq: 6, version: 4, status: 'walkover', winner: 'B', sets: [0, 2], cards: { ...CARDS_NONE, A: { yellow: false, red: true } } } }));
    renderScreen(match());
    await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ });
    fireEvent.click(inRow('Jozef Horváth', 'control.red_label'));
    const dialog = await screen.findByRole('dialog', { name: 'control.red_title' });
    expect(dialog.textContent).toContain('"winner":"Mária Kováčová"');
    fireEvent.click(screen.getByRole('button', { name: /control.red_confirm/ }));
    await waitFor(() => expect(cardCalls()).toHaveLength(1));
    expect(bodyOf(cardCalls()[0])).toMatchObject({ player: 'A', color: 'red' });
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/referee', params: { tournamentId: '' }, ignoreBlocker: true }));
  });

  it('SCO-016 AC5: a refusal keeps the sheet open with its line and changes nothing on screen', async () => {
    fetchMock.mockResolvedValueOnce(answer(409, { code: 'INVALID_STATE' }));
    renderScreen(match());
    await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ });
    fireEvent.click(inRow('Jozef Horváth', 'control.yellow_label'));
    fireEvent.click(await screen.findByRole('button', { name: /control.yellow_confirm/ }));
    expect(await screen.findByText('control.not_possible')).toBeTruthy();
    expect(inRow('Jozef Horváth', 'control.yellow_label').className).not.toContain('card-given');
  });
});
