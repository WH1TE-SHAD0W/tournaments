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
const reasonBox = () => screen.getByLabelText('correction.reason_label') as HTMLTextAreaElement;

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

describe('SCO-012 AC2: a correction saves the new set with its reason, the version and the typed name', () => {
  it('SCO-012 AC2: saving sends the whole set list with the changed set, the reason and the version, and reports the new result', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { correct: { version: 4, status: 'completed', winner: 'A', sets: [2, 0], games: [] } }));
    const onDone = vi.fn();
    renderWithClient(<CorrectionSheet match={completed} onDone={onDone} onClose={() => undefined} />);

    fireEvent.change(screen.getByLabelText('correction.set_label'), { target: { value: '1' } });
    expect(scoreA().value).toBe('11');
    expect(scoreB().value).toBe('5');
    fireEvent.change(scoreB(), { target: { value: '9' } });
    fireEvent.change(reasonBox(), { target: { value: 'Skóre bolo zapísané na nesprávnu stranu' } });
    fireEvent.click(screen.getByRole('button', { name: 'correction.confirm' }));
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({
      version: 3,
      refereeName: 'Dušan Hudák',
      reason: 'Skóre bolo zapísané na nesprávnu stranu',
      deviceId: expect.any(String),
      sets: [
        { pointsA: 11, pointsB: 7 },
        { pointsA: 11, pointsB: 9 },
      ],
    });
    expect(onDone).toHaveBeenCalledWith('correction.done{"n":2,"a":11,"b":9}', 'status');
  });

  it('SCO-012 AC2: a missing reason is not sent; the referee is asked for it and nothing is written', async () => {
    renderWithClient(<CorrectionSheet match={completed} onDone={vi.fn()} onClose={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: 'correction.confirm' }));
    expect(await screen.findByText('correction.reason_error')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('SCO-012 AC1: a correction after the stage is finished is refused and the list is told', () => {
  it('SCO-012 AC1: a 409 INVALID_STATE closes the sheet with the alert text for the list', async () => {
    fetchMock.mockResolvedValueOnce(json(409, { code: 'INVALID_STATE' }));
    const onDone = vi.fn();
    renderWithClient(<CorrectionSheet match={completed} onDone={onDone} onClose={() => undefined} />);
    fireEvent.change(reasonBox(), { target: { value: 'Oprava skóre' } });
    fireEvent.click(screen.getByRole('button', { name: 'correction.confirm' }));
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(onDone).toHaveBeenCalledWith('correction.not_possible', 'alert');
  });

  it('SCO-012 AC1: a stale version is said in the sheet and the typed values stay', async () => {
    fetchMock.mockResolvedValueOnce(json(409, { code: 'STALE_VERSION' }));
    const onDone = vi.fn();
    renderWithClient(<CorrectionSheet match={completed} onDone={onDone} onClose={() => undefined} />);
    fireEvent.change(scoreB(), { target: { value: '9' } });
    fireEvent.change(reasonBox(), { target: { value: 'Oprava skóre' } });
    fireEvent.click(screen.getByRole('button', { name: 'correction.confirm' }));
    expect(await screen.findByText('correction.stale')).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
    expect(scoreB().value).toBe('9');
    expect(reasonBox().value).toBe('Oprava skóre');
  });
});

describe('SCO-012 AC2: a failed send keeps the input and a retry is the same request', () => {
  it('SCO-012 AC2: after no answer the same request id is sent again and the typed values are kept', async () => {
    fetchMock.mockResolvedValueOnce(json(503, { code: 'SERVER_BUSY' }));
    fetchMock.mockResolvedValueOnce(json(200, { correct: { version: 4, status: 'completed', winner: 'A', sets: [2, 0], games: [] } }));
    const onDone = vi.fn();
    renderWithClient(<CorrectionSheet match={completed} onDone={onDone} onClose={() => undefined} />);
    fireEvent.change(scoreA(), { target: { value: '12' } });
    fireEvent.change(reasonBox(), { target: { value: 'Oprava skóre' } });
    fireEvent.click(screen.getByRole('button', { name: 'correction.confirm' }));
    expect(await screen.findByText('correction.no_answer')).toBeTruthy();
    expect(scoreA().value).toBe('12');
    expect(reasonBox().value).toBe('Oprava skóre');

    fireEvent.click(screen.getByRole('button', { name: 'correction.retry' }));
    await vi.waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    const [first, second] = fetchMock.mock.calls.map(([, init]) => init as RequestInit);
    expect((first.headers as Record<string, string>)['X-Request-ID']).toBe((second.headers as Record<string, string>)['X-Request-ID']);
  });
});
