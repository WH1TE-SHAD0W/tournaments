// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CorrectionSheet } from '../CorrectionSheet';
import type { RefereeCompletedMatch } from '../matches-query';

// SCO-012 items 1 and 2: the correction sheet. Fetch is faked; the server's own tests cover the rules.

const stableT = (key: string, options?: Record<string, unknown>) => (options ? `${key}${JSON.stringify(options)}` : key);
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: stableT }) }));
const mockNavigate = vi.fn();
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => mockNavigate }));

const fetchMock = vi.fn();

const completed = {
  id: 'm1',
  version: 3,
  stage: 'group',
  bestOf: 3,
  playerA: { id: 'a', name: 'Jozef Horváth' },
  playerB: { id: 'b', name: 'Mária Kováčová' },
  winner: 'A',
  sets: [
    { index: 1, pointsA: 11, pointsB: 7 },
    { index: 2, pointsA: 11, pointsB: 5 },
  ],
} as RefereeCompletedMatch;

function json(status: number, body: unknown = null): Response {
  return new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function renderWithClient(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const scoreA = () => screen.getByLabelText(/Jozef Horváth/) as HTMLInputElement;
const scoreB = () => screen.getByLabelText(/Mária Kováčová/) as HTMLInputElement;

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('rally_referee_name', 'Dušan Hudák');
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  mockNavigate.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('SCO-012 AC2: a correction saves the new set with the version and the typed name', () => {
  it('SCO-012 AC2: saving sends the whole set list with the changed set and the version, and reports the new result', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { correct: { version: 4, status: 'completed', winner: 'A', sets: [2, 0], games: [] } }));
    const onDone = vi.fn();
    renderWithClient(<CorrectionSheet match={completed} onDone={onDone} onClose={() => undefined} />);

    fireEvent.change(screen.getByLabelText('correction.set_label'), { target: { value: '1' } });
    expect(scoreA().value).toBe('11');
    expect(scoreB().value).toBe('5');
    fireEvent.change(scoreB(), { target: { value: '9' } });
    fireEvent.click(screen.getByRole('button', { name: 'correction.confirm' }));
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({
      version: 3,
      refereeName: 'Dušan Hudák',
      deviceId: expect.any(String),
      sets: [
        { pointsA: 11, pointsB: 7 },
        { pointsA: 11, pointsB: 9 },
      ],
    });
    expect(onDone).toHaveBeenCalledWith('correction.done{"n":2,"a":11,"b":9}', 'status');
  });
});

describe('SCO-012 AC1: a correction after the stage is finished is refused and the list is told', () => {
  it('SCO-012 AC1: a 409 INVALID_STATE closes the sheet with the alert text for the list', async () => {
    fetchMock.mockResolvedValueOnce(json(409, { code: 'INVALID_STATE' }));
    const onDone = vi.fn();
    renderWithClient(<CorrectionSheet match={completed} onDone={onDone} onClose={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: 'correction.confirm' }));
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(onDone).toHaveBeenCalledWith('correction.not_possible', 'alert');
  });

  it('SCO-012 AC1: a stale version is said in the sheet and the typed values stay', async () => {
    fetchMock.mockResolvedValueOnce(json(409, { code: 'STALE_VERSION' }));
    const onDone = vi.fn();
    renderWithClient(<CorrectionSheet match={completed} onDone={onDone} onClose={() => undefined} />);
    fireEvent.change(scoreB(), { target: { value: '9' } });
    fireEvent.click(screen.getByRole('button', { name: 'correction.confirm' }));
    expect(await screen.findByText('correction.stale')).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
    expect(scoreB().value).toBe('9');
  });

  it('SCO-012 AC1 & RUL-006: a correction that would change the winner says so on its own and the sheet stays open', async () => {
    fetchMock.mockResolvedValueOnce(json(409, { code: 'CORRECTION_WINNER_BLOCKED' }));
    const onDone = vi.fn();
    renderWithClient(<CorrectionSheet match={completed} onDone={onDone} onClose={() => undefined} />);
    fireEvent.change(scoreB(), { target: { value: '9' } });
    fireEvent.click(screen.getByRole('button', { name: 'correction.confirm' }));
    expect(await screen.findByText('correction.winner_blocked')).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
    expect(scoreB().value).toBe('9');
  });
});

describe('SCO-012 AC3: a correction that changes who advances shows its knock-on effect before it is confirmed', () => {
  const preview = {
    advancesChange: true,
    needsReset: false,
    standings: [{ groupId: 'g1', groupName: 'Skupina A', before: [], after: [{ playerId: 'b', name: 'Mária Kováčová' }, { playerId: 'a', name: 'Jozef Horváth' }] }],
    qualifiers: { added: [{ playerId: 'b', name: 'Mária Kováčová' }], removed: [{ playerId: 'a', name: 'Jozef Horváth' }], seedsChanged: false },
    bracket: { notStarted: [], started: [] },
  };
  const body = (call: number) => JSON.parse(fetchMock.mock.calls[call]![1].body as string);
  const url = (call: number) => String(fetchMock.mock.calls[call]![0]);
  const requestId = (call: number) => (fetchMock.mock.calls[call]![1].headers as Record<string, string>)['X-Request-ID'];

  it('SCO-012 AC3: KNOCK_ON_CONFIRM_REQUIRED reads the preview and shows who advances, who no longer does and the group\'s new order', async () => {
    fetchMock.mockResolvedValueOnce(json(409, { code: 'KNOCK_ON_CONFIRM_REQUIRED' }));
    fetchMock.mockResolvedValueOnce(json(200, { preview }));
    const onDone = vi.fn();
    renderWithClient(<CorrectionSheet match={completed} onDone={onDone} onClose={() => undefined} />);
    fireEvent.change(scoreA(), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'correction.confirm' }));
    expect(await screen.findByText('correction.knock_on_title')).toBeTruthy();
    expect(url(1)).toContain('/matches/m1/correct/preview');
    expect(body(1)).toMatchObject({ version: 3, sets: [{ pointsA: 5, pointsB: 7 }, { pointsA: 11, pointsB: 5 }] });
    expect(body(1).confirm).toBeUndefined();
    expect(screen.getByText('correction.knock_on_advances{"name":"Mária Kováčová"}')).toBeTruthy();
    expect(screen.getByText('correction.knock_on_drops{"name":"Jozef Horváth"}')).toBeTruthy();
    expect(screen.getByText('correction.knock_on_group{"group":"Skupina A","order":"1. Mária Kováčová, 2. Jozef Horváth"}')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'correction.knock_on_confirm' })).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('SCO-012 AC3: when only the tie the admin decides changes, the sheet says so and names no bracket place', async () => {
    fetchMock.mockResolvedValueOnce(json(409, { code: 'KNOCK_ON_CONFIRM_REQUIRED' }));
    fetchMock.mockResolvedValueOnce(json(200, { preview: { ...preview, standings: [], qualifiers: { added: [], removed: [], seedsChanged: false, tieChanged: true } } }));
    renderWithClient(<CorrectionSheet match={completed} onDone={() => undefined} onClose={() => undefined} />);
    fireEvent.change(scoreA(), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'correction.confirm' }));
    expect(await screen.findByText('correction.knock_on_tie')).toBeTruthy();
    expect(screen.queryByText('correction.knock_on_placing')).toBeNull();
  });

  it('SCO-012 AC3: confirming sends the same correction with confirm and a new request id; the sheet closes with the result', async () => {
    fetchMock.mockResolvedValueOnce(json(409, { code: 'KNOCK_ON_CONFIRM_REQUIRED' }));
    fetchMock.mockResolvedValueOnce(json(200, { preview }));
    fetchMock.mockResolvedValueOnce(json(200, { correct: { version: 4, status: 'completed', winner: 'B', sets: [1, 1], games: [] } }));
    const onDone = vi.fn();
    renderWithClient(<CorrectionSheet match={completed} onDone={onDone} onClose={() => undefined} />);
    fireEvent.change(scoreA(), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'correction.confirm' }));
    fireEvent.click(await screen.findByRole('button', { name: 'correction.knock_on_confirm' }));
    await vi.waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(url(2)).toMatch(/\/matches\/m1\/correct$/);
    expect(body(2)).toMatchObject({ version: 3, confirm: true, sets: [{ pointsA: 5, pointsB: 7 }, { pointsA: 11, pointsB: 5 }] });
    expect(requestId(2)).not.toBe(requestId(0));
  });

  it('SCO-012 AC3: changing a score drops the shown effect, so the next save asks again without confirm', async () => {
    fetchMock.mockResolvedValueOnce(json(409, { code: 'KNOCK_ON_CONFIRM_REQUIRED' }));
    fetchMock.mockResolvedValueOnce(json(200, { preview }));
    renderWithClient(<CorrectionSheet match={completed} onDone={() => undefined} onClose={() => undefined} />);
    fireEvent.change(scoreA(), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'correction.confirm' }));
    expect(await screen.findByText('correction.knock_on_title')).toBeTruthy();
    fireEvent.change(scoreA(), { target: { value: '6' } });
    expect(screen.queryByText('correction.knock_on_title')).toBeNull();
    expect(screen.getByRole('button', { name: 'correction.confirm' })).toBeTruthy();
  });

  it('SCO-012 AC3: a preview that cannot be read says so and keeps the input; nothing is confirmed', async () => {
    fetchMock.mockResolvedValueOnce(json(409, { code: 'KNOCK_ON_CONFIRM_REQUIRED' }));
    fetchMock.mockResolvedValueOnce(json(409, { code: 'STALE_VERSION' }));
    renderWithClient(<CorrectionSheet match={completed} onDone={() => undefined} onClose={() => undefined} />);
    fireEvent.change(scoreA(), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'correction.confirm' }));
    expect(await screen.findByText('correction.knock_on_failed')).toBeTruthy();
    expect(scoreA().value).toBe('5');
    expect(screen.queryByText('correction.knock_on_title')).toBeNull();
  });
});

describe('SCO-012 AC2: a failed send keeps the input and a retry is the same request', () => {
  it('SCO-012 AC2: after no answer the same request id is sent again and the typed values are kept', async () => {
    fetchMock.mockResolvedValueOnce(json(503, { code: 'SERVER_BUSY' }));
    fetchMock.mockResolvedValueOnce(json(200, { correct: { version: 4, status: 'completed', winner: 'A', sets: [2, 0], games: [] } }));
    const onDone = vi.fn();
    renderWithClient(<CorrectionSheet match={completed} onDone={onDone} onClose={() => undefined} />);
    fireEvent.change(scoreA(), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'correction.confirm' }));
    expect(await screen.findByText('correction.no_answer')).toBeTruthy();
    expect(scoreA().value).toBe('12');

    fireEvent.click(screen.getByRole('button', { name: 'correction.retry' }));
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    const [first, second] = fetchMock.mock.calls.map(([, init]) => init as RequestInit);
    expect((first.headers as Record<string, string>)['X-Request-ID']).toBe((second.headers as Record<string, string>)['X-Request-ID']);
  });
});
