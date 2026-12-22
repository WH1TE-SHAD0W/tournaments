// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RetireSheet } from '../RetireSheet';
import { peekVisitNotice, clearVisitNotice } from '../visit-notice';
import type { RefereeMatch } from '../matches-query';

// SCO-010 item 2 (RUL-014 AC2): the retirement sheet. Fetch is faked; the real server is covered by the server's tests.

const stableT = (key: string, options?: Record<string, unknown>) => (options ? `${key}${JSON.stringify(options)}` : key);
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: stableT }) }));
const mockNavigate = vi.fn();
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => mockNavigate }));

const fetchMock = vi.fn();

const match = {
  id: 'm1', version: 7, status: 'in_play', stage: 'group', round: 1, queuePosition: 0, divisionName: 'Muži 18-35', groupName: 'Skupina A',
  playerA: { id: 'a', name: 'Jozef Horváth' }, playerB: { id: 'b', name: 'Mária Kováčová' }, refereeName: 'Dušan Hudák', lock: 'own', score: null,
  calledAt: null, noShowAt: null, bestOf: 3,
} as unknown as RefereeMatch;

function json(status: number, body: unknown = null): Response {
  return new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function renderSheet(onClose = () => undefined, shown: RefereeMatch = match) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <RetireSheet match={shown} seq={5} version={7} onClose={onClose} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  fetchMock.mockReset();
  mockNavigate.mockReset();
  clearVisitNotice();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  clearVisitNotice();
});

describe('SCO-010 AC2: the referee records a retirement mid-match, after a confirmation', () => {
  it('SCO-010 AC2: the retiring player is chosen, the other one is shown as the winner, and the confirm sends the side, seq and version', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { retire: { seq: 5, version: 8, status: 'retired', winner: 'B', sets: [0, 1] } }));
    renderSheet();
    const confirm = screen.getByRole('button', { name: 'retire.confirm' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: /Jozef Horváth/ }));
    expect(screen.getByText('retire.advances{"name":"Mária Kováčová"}')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'retire.confirm' }));

    await vi.waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/referee', params: { tournamentId: '' }, ignoreBlocker: true }));
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/referee/matches/m1/retire');
    expect(JSON.parse(init.body as string)).toMatchObject({ version: 7, seq: 5, retiringSide: 'A' });
    expect(peekVisitNotice()).toEqual({ text: 'retire.done{"name":"Mária Kováčová"}', tone: 'status' });
  });

  it('SCO-010 AC2: a lost answer keeps the choice; the retry is the same request id and side', async () => {
    fetchMock.mockResolvedValueOnce(json(503, { code: 'SERVER_BUSY' }));
    fetchMock.mockResolvedValueOnce(json(200, { retire: { seq: 5, version: 8, status: 'retired', winner: 'A', sets: [1, 0] } }));
    renderSheet();
    fireEvent.click(screen.getByRole('button', { name: /Mária Kováčová/ }));
    fireEvent.click(screen.getByRole('button', { name: 'retire.confirm' }));
    await screen.findByText('retire.no_answer');
    expect(screen.getByRole('button', { name: /Mária Kováčová/ }).getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'retire.retry' }));
    await vi.waitFor(() => expect(mockNavigate).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [first, second] = fetchMock.mock.calls.map(([, init]) => init as RequestInit);
    expect((first.headers as Record<string, string>)['X-Request-ID']).toBe((second.headers as Record<string, string>)['X-Request-ID']);
    expect(JSON.parse(second.body as string)).toMatchObject({ retiringSide: 'B' });
  });

  it('SCO-010 AC2: a 409 CONFLICT from the request-id check counts as no answer, so the same request is sent again', async () => {
    fetchMock.mockResolvedValueOnce(json(409, { code: 'CONFLICT' }));
    fetchMock.mockResolvedValueOnce(json(200, { retire: { seq: 5, version: 8, status: 'retired', winner: 'B', sets: [0, 1] } }));
    renderSheet();
    fireEvent.click(screen.getByRole('button', { name: /Jozef Horváth/ }));
    fireEvent.click(screen.getByRole('button', { name: 'retire.confirm' }));
    await screen.findByText('retire.no_answer');
    fireEvent.click(screen.getByRole('button', { name: 'retire.retry' }));
    await vi.waitFor(() => expect(mockNavigate).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('SCO-010 AC2: a stale version is said in the sheet, and the sheet stays open with the choice', async () => {
    fetchMock.mockResolvedValueOnce(json(409, { code: 'STALE_VERSION', match: {} }));
    const onClose = vi.fn();
    renderSheet(onClose);
    fireEvent.click(screen.getByRole('button', { name: /Jozef Horváth/ }));
    fireEvent.click(screen.getByRole('button', { name: 'retire.confirm' }));
    await screen.findByText('retire.stale');
    expect(onClose).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('SCO-010 AC2: a match that is no longer in play leaves for the list with an alert notice', async () => {
    fetchMock.mockResolvedValueOnce(json(409, { code: 'INVALID_STATE', match: {} }));
    renderSheet();
    fireEvent.click(screen.getByRole('button', { name: /Jozef Horváth/ }));
    fireEvent.click(screen.getByRole('button', { name: 'retire.confirm' }));
    await vi.waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/t/$tournamentId/referee', params: { tournamentId: '' }, ignoreBlocker: true }));
    expect(peekVisitNotice()).toEqual({ text: 'retire.not_possible', tone: 'alert' });
  });
});

describe('REG-008 AC6: nicknames in the retirement sheet', () => {
  it('SCO-002 AC4, REG-008 AC6: the score, the choice and the winner line show the nickname', () => {
    const { container } = renderSheet(undefined, { ...match, playerB: { ...match.playerB, nickname: 'Majka' } } as RefereeMatch);
    expect(container.querySelectorAll('.player-nickname')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: /Jozef Horváth/ }));
    expect(screen.getByText('retire.advances{"name":"Mária Kováčová · Majka"}')).toBeTruthy();
  });
});
