// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import { act, cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ScoringScreen } from '../ScoringScreen';
import { LiveProvider } from '@/lib/live/provider';
import { makeLiveClient } from './live-client';

// SCO-006 AC1 to AC3 on the scoring screen: the question opens by itself for a finished set, Confirm sends the
// confirm-set through the same sender, Cancel keeps the set open, the refusals say what happened, and the focus
// stays in the dialog. Fetch is faked here; the real server is covered by scoring-real-server.test.tsx.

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

/** A live match of the phone's own, with 10:9 confirmed in the first set (one point from a finished set). */
const match = (over: Record<string, unknown> = {}) => ({
  id: 'm1', version: 3, status: 'in_play', stage: 'group', round: 1, queuePosition: 0, divisionName: 'Muži 18-35', groupName: 'Skupina A',
  playerA: { id: 'a', name: 'Jozef Horváth' }, playerB: { id: 'b', name: 'Mária Kováčová' }, refereeName: 'Dušan Hudák', lock: 'own',
  calledAt: null, noShowAt: null, bestOf: 3,
  score: { currentSet: 1, pointsA: 10, pointsB: 9, setsA: 0, setsB: 0, lastTapSeq: 20 }, ...over,
});

/** Re-renders the screen with the current mock state of the leave question (the router's blocker is a mock here). */
let rerenderScreen: () => void = () => undefined;
function renderScreen(m: Record<string, unknown> | null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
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
/** A tap reply that makes the set 11:9 (finished, not stored). */
const finishingTap = () => answer(200, { tap: { seq: 21, version: 3, currentSet: 1, points: [11, 9], sets: [0, 0], server: 'A', setFinished: true, matchWon: false } });
const confirmOk = (over: Record<string, unknown> = {}) =>
  answer(200, {
    confirm: {
      seq: 22, version: 4, set: { index: 1, pointsA: 11, pointsB: 9, startedAt: null, endedAt: '2026-12-29T10:00:00.000Z' },
      sets: [1, 0], matchWon: false, next: { currentSet: 2, points: [0, 0], server: 'A' }, ...over,
    },
  });
const requestId = (call: unknown[]) => (call[1] as { headers: Record<string, string> }).headers['X-Request-ID'];
const bodyOf = (call: unknown[]) => JSON.parse((call[1] as { body: string }).body) as Record<string, unknown>;

/** Taps the phone's own panel once: the finishing tap of the set (10:9 to 11:9). */
async function finishTheSet() {
  renderScreen(match());
  fireEvent.click(await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ }));
  return screen.findByRole('dialog');
}
const confirmButton = () => screen.getByRole('button', { name: 'score.confirm_set' }) as HTMLButtonElement;
const cancelButton = () => screen.getByRole('button', { name: 'score.confirm_cancel' }) as HTMLButtonElement;
const undoButton = () => screen.getByRole('button', { name: 'score.undo' }) as HTMLButtonElement;

beforeEach(() => {
  fetchMock.mockReset();
  mockGet.mockReset();
  mockNavigate.mockReset();
  mockBlocker.status = 'idle';
  // Like the router's blocker: Zostať (reset) closes the leave question.
  mockBlocker.reset = vi.fn(() => {
    mockBlocker.status = 'idle';
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('SCO-006 AC1: the question opens by itself as soon as the confirmed score is a finished set', () => {
  it('SCO-006 AC1: the finishing tap is answered, and then the question opens with the set number, both names and the points', async () => {
    fetchMock.mockResolvedValueOnce(finishingTap());
    const dialog = await finishTheSet();
    expect(dialog.textContent).toContain('score.confirm_title');
    expect(screen.getByText('score.confirm_text{"set":1}')).toBeTruthy();
    expect(dialog.textContent).toContain('Jozef Horváth');
    expect(dialog.textContent).toContain('Mária Kováčová');
    expect(dialog.textContent).toContain('score.confirm_score{"a":11,"b":9}');
  });

  it('SCO-006 AC1: a waiting tap that would finish the set does not open the question; it opens once the server answers the finishing tap', async () => {
    let answerTap: (v: unknown) => void = () => undefined;
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => (answerTap = resolve)));
    renderScreen(match());
    fireEvent.click(await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await act(async () => answerTap(finishingTap()));
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('SCO-006 AC1: a reload with a finished, unconfirmed set asks at once', async () => {
    renderScreen(match({ score: { currentSet: 1, pointsA: 11, pointsB: 9, setsA: 0, setsB: 0, lastTapSeq: 20 } }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('SCO-006 AC1: a match the list shows as won (the stored sets reach the count) does not ask a set again', async () => {
    renderScreen(match({ score: { currentSet: 3, pointsA: 0, pointsB: 0, setsA: 2, setsB: 0, lastTapSeq: 20 } }));
    expect(await screen.findByText('score.match_won')).toBeTruthy();
    // No SET question (SCO-006); the match question of SCO-007 opens for the stored won match, so it is not checked here.
    expect(screen.queryByRole('dialog', { name: 'score.confirm_title' })).toBeNull();
  });
});

describe('SCO-006 AC1: the dialog is a real dialog: the safe start, a grace for the finger, Tab inside, Escape, focus back', () => {
  it('SCO-006 AC1: focus starts on "Pokračovať v hre" (cancel), so a fast tapping finger does not confirm by accident', async () => {
    fetchMock.mockResolvedValueOnce(finishingTap());
    await finishTheSet();
    // The dialog keeps focus in its own cycle: wait for the focus to land before checking it (SCO-006 AC1).
    await waitFor(() => expect(document.activeElement).toBe(cancelButton()));
  });

  it('SCO-006 AC1: Confirm is off at first, so a press in the first moment after it opens sends nothing; after the moment it works', async () => {
    fetchMock.mockResolvedValueOnce(finishingTap());
    await finishTheSet();
    expect(confirmButton().disabled).toBe(true);
    fireEvent.click(confirmButton());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(confirmButton().disabled).toBe(false));
  });

  it('SCO-006 AC1: Tab and Shift+Tab stay inside the dialog, and Escape cancels it', async () => {
    fetchMock.mockResolvedValueOnce(finishingTap());
    await finishTheSet();
    await waitFor(() => expect(confirmButton().disabled).toBe(false));
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(confirmButton());
    fireEvent.keyDown(document, { key: 'Tab' });
    // Tab wraps focus back to Cancel inside the dialog; the focus lands after the key event, so wait for it (SCO-006 AC1).
    await waitFor(() => expect(document.activeElement).toBe(cancelButton()));
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(confirmButton());
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('SCO-006 AC3: when the question closes, focus goes back to the Undo button (the panel the tap came from is off)', async () => {
    fetchMock.mockResolvedValueOnce(finishingTap());
    await finishTheSet();
    fireEvent.click(cancelButton());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(undoButton());
  });
});

describe('SCO-006 AC2: Confirm sends the confirm-set through the same sender, and the reply replaces the confirmed state', () => {
  it('SCO-006 AC2: Confirm sends one request with the next seq, the version on screen and one request id; the reply opens the next set at 0:0', async () => {
    fetchMock.mockResolvedValueOnce(finishingTap()).mockResolvedValueOnce(confirmOk());
    await finishTheSet();
    await waitFor(() => expect(confirmButton().disabled).toBe(false));
    fireEvent.click(confirmButton());
    expect(await screen.findByRole('button', { name: 'score.panel_label{"name":"Jozef Horváth","sets":1,"points":0}' })).toBeTruthy();
    expect(fetchMock.mock.calls[1][0]).toBe('/api/referee/matches/m1/confirm-set');
    expect(bodyOf(fetchMock.mock.calls[1])).toMatchObject({ seq: 22, version: 3 });
    expect(requestId(fetchMock.mock.calls[1])).toMatch(/\S/);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('score.set_confirmed');
    expect((screen.getByRole('button', { name: /panel_label.*Jozef Horváth/ }) as HTMLButtonElement).textContent).toContain('0');
  });

  it('SCO-006 AC2: while the confirm is out the dialog says it waits, Confirm and Cancel are off, and Undo is off', async () => {
    let answerConfirm: (v: unknown) => void = () => undefined;
    fetchMock.mockResolvedValueOnce(finishingTap()).mockImplementationOnce(() => new Promise((resolve) => (answerConfirm = resolve)));
    await finishTheSet();
    await waitFor(() => expect(confirmButton().disabled).toBe(false));
    fireEvent.click(confirmButton());
    expect(await screen.findByText('score.confirm_waiting')).toBeTruthy();
    expect(confirmButton().disabled).toBe(true);
    expect(cancelButton().disabled).toBe(true);
    expect(undoButton().disabled).toBe(true);
    await act(async () => answerConfirm(confirmOk()));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('LIV-003 AC3, SCO-006 AC2: a lost confirm answer is sent again with the same request id and seq, and the set is stored once', async () => {
    fetchMock
      .mockResolvedValueOnce(finishingTap())
      .mockRejectedValueOnce(new TypeError('network lost'))
      .mockResolvedValueOnce(confirmOk());
    await finishTheSet();
    await waitFor(() => expect(confirmButton().disabled).toBe(false));
    fireEvent.click(confirmButton());
    expect(await screen.findByRole('button', { name: 'score.panel_label{"name":"Jozef Horváth","sets":1,"points":0}' })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(requestId(fetchMock.mock.calls[2])).toBe(requestId(fetchMock.mock.calls[1]));
    expect(bodyOf(fetchMock.mock.calls[2])).toMatchObject({ seq: 22, version: 3 });
  });

  it('SCO-006 AC2: the set that wins the match opens no next set: the screen says the match is won and asks no set again', async () => {
    fetchMock
      .mockResolvedValueOnce(finishingTap())
      .mockResolvedValueOnce(confirmOk({ sets: [2, 0], matchWon: true, next: null }));
    await finishTheSet();
    await waitFor(() => expect(confirmButton().disabled).toBe(false));
    fireEvent.click(confirmButton());
    expect(await screen.findByText('score.match_won')).toBeTruthy();
    // No SET question: the match question of SCO-007 is the one that opens here.
    expect(screen.queryByRole('dialog', { name: 'score.confirm_title' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'score.confirm_open' })).toBeNull();
  });
});

describe('SCO-006 AC3: Cancel keeps the set open; the question is not put back by itself, the visible button brings it back', () => {
  it('SCO-006 AC3: Cancel keeps the set open: the panels are off, Undo works, and no point is added past the finished score', async () => {
    fetchMock.mockResolvedValueOnce(finishingTap());
    await finishTheSet();
    fireEvent.click(cancelButton());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect((screen.getByRole('button', { name: /panel_label.*Jozef Horváth/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(undoButton().disabled).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('SCO-006 AC3: after a cancel the question does not pop open again by itself, and the visible button opens it again', async () => {
    fetchMock.mockResolvedValueOnce(finishingTap());
    await finishTheSet();
    fireEvent.click(cancelButton());
    await act(async () => undefined);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'score.confirm_open' }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('SCO-006 AC3, SCO-008 AC1: Undo of the point after a cancel and the point again opens the question for the set finished anew', async () => {
    fetchMock
      .mockResolvedValueOnce(finishingTap())
      .mockResolvedValueOnce(answer(200, { undo: { seq: 22, version: 3, currentSet: 1, points: [10, 9], sets: [0, 0], server: 'A', reopened: false, setFinished: false, matchWon: false } }))
      .mockResolvedValueOnce(answer(200, { tap: { seq: 23, version: 3, currentSet: 1, points: [11, 9], sets: [0, 0], server: 'A', setFinished: true, matchWon: false } }));
    await finishTheSet();
    fireEvent.click(cancelButton());
    fireEvent.click(undoButton());
    expect(await screen.findByText('score.undo_done')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /panel_label.*Jozef Horváth/ }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('SCO-008 AC1, SCO-006 AC1: undo after a confirmed set reopens it: the question opens again with the set number and the sets of the reopened set', async () => {
    fetchMock
      .mockResolvedValueOnce(finishingTap())
      .mockResolvedValueOnce(confirmOk())
      .mockResolvedValueOnce(answer(200, { undo: { seq: 23, version: 4, currentSet: 1, points: [11, 9], sets: [0, 0], server: 'A', reopened: true, setFinished: true, matchWon: false } }));
    await finishTheSet();
    await waitFor(() => expect(confirmButton().disabled).toBe(false));
    fireEvent.click(confirmButton());
    expect(await screen.findByRole('button', { name: 'score.panel_label{"name":"Jozef Horváth","sets":1,"points":0}' })).toBeTruthy();
    fireEvent.click(undoButton());
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(screen.getByText('score.confirm_text{"set":1}')).toBeTruthy();
    expect(bodyOf(fetchMock.mock.calls[2])).toMatchObject({ seq: 23, version: 4 });
  });
});

describe('SCO-006 AC2: every refusal says what happened, with its own text, and a lost answer is not a scary refusal', () => {
  it('SCO-006 AC2: STALE_VERSION says the set was not stored and the score is the server\'s; the question does not come back by itself', async () => {
    fetchMock.mockResolvedValueOnce(finishingTap()).mockResolvedValueOnce(answer(409, { code: 'STALE_VERSION' }));
    await finishTheSet();
    await waitFor(() => expect(confirmButton().disabled).toBe(false));
    fireEvent.click(confirmButton());
    expect(await screen.findByText('score.confirm_stale')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'score.confirm_open' })).toBeTruthy();
  });

  it('SCO-006 AC2: INVALID_STATE says the set cannot be stored now, with its own text', async () => {
    fetchMock.mockResolvedValueOnce(finishingTap()).mockResolvedValueOnce(answer(409, { code: 'INVALID_STATE' }));
    await finishTheSet();
    await waitFor(() => expect(confirmButton().disabled).toBe(false));
    fireEvent.click(confirmButton());
    expect(await screen.findByText('score.confirm_invalid')).toBeTruthy();
  });

  it('SCO-004 AC4: a 401 on the confirm shows the session notice', async () => {
    fetchMock.mockResolvedValueOnce(finishingTap()).mockResolvedValueOnce(answer(401, {}));
    await finishTheSet();
    await waitFor(() => expect(confirmButton().disabled).toBe(false));
    fireEvent.click(confirmButton());
    expect(await screen.findByText('score.notice_session')).toBeTruthy();
  });

  it('SCO-006 AC2: a CONFLICT whose server state shows the set stored is the set stored, not a refusal', async () => {
    fetchMock
      .mockResolvedValueOnce(finishingTap())
      .mockResolvedValueOnce(answer(409, { code: 'CONFLICT', match: { version: 4, bestOf: 3, live: { currentSet: 2, pointsA: 0, pointsB: 0, lastTapSeq: 21 }, games: [{ pointsA: 11, pointsB: 9 }] } }));
    await finishTheSet();
    await waitFor(() => expect(confirmButton().disabled).toBe(false));
    fireEvent.click(confirmButton());
    expect(await screen.findByRole('button', { name: 'score.panel_label{"name":"Jozef Horváth","sets":1,"points":0}' })).toBeTruthy();
    expect(screen.queryByText('score.confirm_conflict')).toBeNull();
    expect(screen.queryByText('score.confirm_unknown')).toBeNull();
  });

  it('SCO-006 AC2: a 503 is no answer: the same confirm is sent again with the same request id and seq', async () => {
    fetchMock
      .mockResolvedValueOnce(finishingTap())
      .mockResolvedValueOnce(answer(503, {}))
      .mockResolvedValueOnce(confirmOk());
    await finishTheSet();
    await waitFor(() => expect(confirmButton().disabled).toBe(false));
    fireEvent.click(confirmButton());
    expect(await screen.findByRole('button', { name: 'score.panel_label{"name":"Jozef Horváth","sets":1,"points":0}' })).toBeTruthy();
    expect(requestId(fetchMock.mock.calls[2])).toBe(requestId(fetchMock.mock.calls[1]));
  });

  it('SCO-006 AC2: leaving the screen while the confirm waits asks first, and says the set is not confirmed yet', async () => {
    let answerConfirm: (v: unknown) => void = () => undefined;
    fetchMock.mockResolvedValueOnce(finishingTap()).mockImplementationOnce(() => new Promise((resolve) => (answerConfirm = resolve)));
    await finishTheSet();
    mockBlocker.status = 'blocked';
    await waitFor(() => expect(confirmButton().disabled).toBe(false));
    fireEvent.click(confirmButton());
    expect(await screen.findByText('score.leave_confirm')).toBeTruthy();
    await act(async () => answerConfirm(confirmOk()));
  });
});

describe('LIV-003 AC3, SCO-006 AC2: the 30 s hint for a confirm is inside the question, where the referee looks', () => {
  it('SCO-006 AC2: after 30 s without an answer to Confirm the dialog itself says to call the desk, and the question stays', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fetchMock.mockResolvedValueOnce(finishingTap()).mockRejectedValue(new TypeError('network'));
    await finishTheSet();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    fireEvent.click(confirmButton());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(31_000);
    });
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('alert').textContent).toContain('score.confirm_call_desk');
    expect(confirmButton().disabled).toBe(true);
    expect(fetchMock.mock.calls.length).toBeGreaterThan(2);
  });
});

describe('SCO-005 AC4, SCO-006 AC1: the finish question and the leave question are never both open', () => {
  it('SCO-006 AC1, SCO-005 AC4: a finishing answer that arrives after the referee pressed back: only the leave question is open, focus and Tab stay in it, Escape answers only it', async () => {
    let answerTap: (v: unknown) => void = () => undefined;
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => (answerTap = resolve)));
    renderScreen(match());
    fireEvent.click(await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    mockBlocker.status = 'blocked';
    await act(async () => answerTap(finishingTap()));
    const dialogs = screen.getAllByRole('dialog');
    expect(dialogs).toHaveLength(1);
    expect(dialogs[0].textContent).toContain('score.leave_title');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'score.stay' }));
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(dialogs[0].contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(mockBlocker.reset).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('score.confirm_title')).toBeNull();
    // After Zostať the question opens again for the finished set.
    rerenderScreen();
    expect(screen.getByRole('dialog').textContent).toContain('score.confirm_title');
  });

  it('SCO-006 AC1, SCO-005 AC4: the referee presses back while the finish question is open: the leave question replaces it, focus stays in it, Escape answers only it', async () => {
    fetchMock.mockResolvedValueOnce(finishingTap());
    await finishTheSet();
    // The dialog keeps focus in its own cycle: wait for the focus to land before checking it (SCO-006 AC1).
    await waitFor(() => expect(document.activeElement).toBe(cancelButton()));
    mockBlocker.status = 'blocked';
    rerenderScreen();
    const dialogs = screen.getAllByRole('dialog');
    expect(dialogs).toHaveLength(1);
    expect(dialogs[0].textContent).toContain('score.leave_title');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'score.stay' }));
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(dialogs[0].contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(mockBlocker.reset).toHaveBeenCalledTimes(1);
    rerenderScreen();
    expect(screen.getByRole('dialog').textContent).toContain('score.confirm_title');
  });
});

describe('SCO-006 AC2: a stored won set leaves no set marked as the current one', () => {
  it('SCO-006 AC2, SCO-005 AC2: after the deciding set is stored no set is marked current: no serve ball and no set strip', async () => {
    fetchMock
      .mockResolvedValueOnce(finishingTap())
      .mockResolvedValueOnce(confirmOk({ sets: [2, 0], matchWon: true, next: null }));
    await finishTheSet();
    await waitFor(() => expect(confirmButton().disabled).toBe(false));
    fireEvent.click(confirmButton());
    expect(await screen.findByText('score.match_won')).toBeTruthy();
    // No set is played on: no serve ball for either player, and no set strip marks a current set (#1314).
    expect(screen.queryByTestId('serving')).toBeNull();
    expect(document.querySelector('.ref-game-summary')).toBeNull();
  });
});
