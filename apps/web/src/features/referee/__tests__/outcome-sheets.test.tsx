// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WalkoverSheet } from '../WalkoverSheet';
import { NoShowTimer } from '../NoShowTimer';
import { IssueSheet } from '../IssueSheet';
import type { RefereeMatch } from '../matches-query';

// SCO-010 items 1 and 3, SCO-011: the walkover sheet, the no-show timer and the issue sheet. Fetch is faked; the real
// server is covered by the server's own tests.

const stableT = (key: string, options?: Record<string, unknown>) => (options ? `${key}${JSON.stringify(options)}` : key);
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: stableT }) }));
const mockNavigate = vi.fn();
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => mockNavigate }));

const fetchMock = vi.fn();

const match = {
  id: 'm1', version: 4, status: 'called', stage: 'group', round: 1, queuePosition: 0, divisionName: 'Muži 18-35', groupName: 'Skupina A',
  playerA: { id: 'a', name: 'Jozef Horváth' }, playerB: { id: 'b', name: 'Mária Kováčová' }, refereeName: null, lock: 'none', score: null,
  calledAt: null, noShowAt: null, bestOf: 3,
} as unknown as RefereeMatch;

function json(status: number, body: unknown = null): Response {
  return new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function renderWithClient(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('rally_referee_name', 'Dušan Hudák');
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  mockNavigate.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('SCO-010 AC1: the referee records a walkover for either player, after a confirmation', () => {
  it('SCO-010 AC1: the player who did not come is chosen; the other advances; the request carries the version and the same request id on a retry', async () => {
    fetchMock.mockResolvedValueOnce(json(503, { code: 'SERVER_BUSY' }));
    fetchMock.mockResolvedValueOnce(json(200, { walkover: { version: 5, status: 'walkover', winner: 'B', sets: [0, 2] } }));
    const onDone = vi.fn();
    renderWithClient(<WalkoverSheet match={match} tableLabel="1" onDone={onDone} onClose={() => undefined} />);

    fireEvent.click(screen.getByRole('button', { name: /Jozef Horváth/ }));
    expect(screen.getByText('walkover.advances{"name":"Mária Kováčová"}')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'walkover.confirm' }));
    await screen.findByText('walkover.no_answer');

    // The choice is kept; the retry is the same request.
    expect(screen.getByRole('button', { name: 'walkover.retry' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'walkover.retry' }));
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [first, second] = fetchMock.mock.calls.map(([, init]) => init as RequestInit);
    expect(JSON.parse(first.body as string)).toMatchObject({ version: 4, winner: 'B', refereeName: 'Dušan Hudák' });
    expect((first.headers as Record<string, string>)['X-Request-ID']).toBe((second.headers as Record<string, string>)['X-Request-ID']);
    expect(onDone).toHaveBeenCalledWith('walkover.done{"name":"Mária Kováčová"}', 'status');
  });

  it('SCO-010 AC1: a stale version is said in the sheet, and the sheet stays open with the referee\'s choice', async () => {
    fetchMock.mockResolvedValueOnce(json(409, { code: 'STALE_VERSION' }));
    const onDone = vi.fn();
    renderWithClient(<WalkoverSheet match={match} tableLabel="1" onDone={onDone} onClose={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: /Mária Kováčová/ }));
    fireEvent.click(screen.getByRole('button', { name: 'walkover.confirm' }));
    await screen.findByText('walkover.stale');
    expect(onDone).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Mária Kováčová/ }).getAttribute('aria-pressed')).toBe('true');
  });

  it('SCO-010 AC1: a match that is no longer a walkover closes the sheet with a notice for the list', async () => {
    fetchMock.mockResolvedValueOnce(json(409, { code: 'INVALID_STATE' }));
    const onDone = vi.fn();
    renderWithClient(<WalkoverSheet match={match} tableLabel="1" onDone={onDone} onClose={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: /Jozef Horváth/ }));
    fireEvent.click(screen.getByRole('button', { name: 'walkover.confirm' }));
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledWith('walkover.not_possible', 'alert'));
  });

  it('SCO-010 AC1: the confirm is off until a player is chosen, and a name over 40 characters is refused', () => {
    renderWithClient(<WalkoverSheet match={match} tableLabel="1" onDone={() => undefined} onClose={() => undefined} />);
    expect((screen.getByRole('button', { name: 'walkover.confirm' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /Jozef Horváth/ }));
    fireEvent.change(screen.getByLabelText('start.name_label'), { target: { value: 'x'.repeat(41) } });
    fireEvent.click(screen.getByRole('button', { name: 'walkover.confirm' }));
    expect(screen.getByText('start.error_name')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('SCO-011 AC1, AC2: the no-show timer runs to the server mark and prompts a walkover', () => {
  it('SCO-011 AC1: the timer counts down from the server mark and is not started by the referee', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-29T10:00:00.000Z'));
    renderWithClient(<NoShowTimer calledAt="2026-12-29T10:00:00.000Z" noShowAt="2026-12-29T10:10:00.000Z" onWalkover={() => undefined} />);
    expect(screen.getByTestId('no-show-clock').textContent).toBe('10:00');
    expect(screen.getByText('no_show.waiting')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /časovač|Spustiť|Pozastaviť/i })).toBeNull();
    act(() => {
      vi.advanceTimersByTime(65_000);
    });
    expect(screen.getByTestId('no-show-clock').textContent).toBe('08:55');
  });

  it('SCO-011 AC2: when it runs out the referee is prompted to record a walkover, and the prompt opens the walkover', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-29T10:00:00.000Z'));
    const onWalkover = vi.fn();
    renderWithClient(<NoShowTimer calledAt="2026-12-29T10:00:00.000Z" noShowAt="2026-12-29T10:10:00.000Z" onWalkover={onWalkover} />);
    expect(screen.queryByRole('button', { name: 'no_show.record' })).toBeNull();
    act(() => {
      vi.advanceTimersByTime(600_000);
    });
    expect(screen.getByText('no_show.elapsed{"count":10}')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'no_show.record' }));
    expect(onWalkover).toHaveBeenCalledTimes(1);
  });

  it('SCO-011 AC2: the minutes in the prompt are the timer length the server set, not a fixed ten', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-29T10:00:00.000Z'));
    renderWithClient(<NoShowTimer calledAt="2026-12-29T10:00:00.000Z" noShowAt="2026-12-29T10:03:00.000Z" onWalkover={() => undefined} />);
    act(() => {
      vi.advanceTimersByTime(180_000);
    });
    expect(screen.getByText('no_show.elapsed{"count":3}')).toBeTruthy();
    expect(screen.queryByText(/no_show.elapsed\{"count":10\}/)).toBeNull();
  });
});

describe('SCO-010 AC3: the referee flags an issue of three kinds, with the name and no note', () => {
  it('SCO-010 AC3: only injury, dispute and table problem are offered', () => {
    renderWithClient(<IssueSheet match={match} tableLabel="1" onDone={() => undefined} onClose={() => undefined} />);
    const options = screen.getAllByRole('option').map((o) => o.getAttribute('value'));
    expect(options).toEqual(['', 'injury', 'dispute', 'table_problem']);
    expect(screen.queryByRole('textbox', { name: /poznámk|iné/i })).toBeNull();
  });

  it('SCO-010 AC3: a flag that is sent is answered with the flag; a second open flag of the same kind says it is already open', async () => {
    fetchMock.mockResolvedValueOnce(json(201, { id: 'f1', kind: 'dispute', matchId: 'm1', tableId: 't1', createdAt: '2026-12-29T10:00:00.000Z', alreadyOpen: true }));
    const onDone = vi.fn();
    renderWithClient(<IssueSheet match={match} tableLabel="1" onDone={onDone} onClose={() => undefined} />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'dispute' } });
    fireEvent.click(screen.getByRole('button', { name: 'issue.submit' }));
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledWith('issue.sent_already', 'status'));
    const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
    expect(body).toMatchObject({ kind: 'dispute', refereeName: 'Dušan Hudák' });
    expect(Object.keys(body).sort()).toEqual(['deviceId', 'kind', 'refereeName']);
  });

  it('SCO-010 AC3: a flag on a finished match is refused and the refusal is shown', async () => {
    fetchMock.mockResolvedValueOnce(json(409, { code: 'INVALID_STATE' }));
    const onDone = vi.fn();
    renderWithClient(<IssueSheet match={match} tableLabel="1" onDone={onDone} onClose={() => undefined} />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'injury' } });
    fireEvent.click(screen.getByRole('button', { name: 'issue.submit' }));
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledWith('issue.refused', 'alert'));
  });

  it('SCO-010 AC3: a lost answer keeps the kind and the name, and the retry sends the same request id', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    fetchMock.mockResolvedValueOnce(json(201, { id: 'f2', kind: 'table_problem', matchId: 'm1', tableId: 't1', createdAt: '2026-12-29T10:00:00.000Z', alreadyOpen: false }));
    const onDone = vi.fn();
    renderWithClient(<IssueSheet match={match} tableLabel="1" onDone={onDone} onClose={() => undefined} />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'table_problem' } });
    fireEvent.click(screen.getByRole('button', { name: 'issue.submit' }));
    await screen.findByText('issue.no_answer');
    expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('table_problem');
    fireEvent.click(screen.getByRole('button', { name: 'issue.retry' }));
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledWith('issue.sent', 'status'));
    const [a, b] = fetchMock.mock.calls.map(([, init]) => (init as RequestInit).headers as Record<string, string>);
    expect(a['X-Request-ID']).toBe(b['X-Request-ID']);
  });
});
