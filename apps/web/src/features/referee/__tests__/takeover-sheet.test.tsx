// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TakeoverSheet } from '../TakeoverSheet';
import type { RefereeMatch } from '../matches-query';

// SCO-004 AC2: the takeover confirmation sheet. Fetch is faked; the real server is covered by the server's own tests.

const stableT = (key: string, options?: Record<string, unknown>) => (options ? `${key}${JSON.stringify(options)}` : key);
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: stableT }) }));
const mockNavigate = vi.fn();
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => mockNavigate }));

const fetchMock = vi.fn();

const match = {
  id: 'm1', version: 9, status: 'in_play', stage: 'group', round: 1, queuePosition: 0, divisionName: 'Muži 18-35', groupName: 'Skupina A',
  playerA: { id: 'a', name: 'Jozef Horváth' }, playerB: { id: 'b', name: 'Mária Kováčová' }, refereeName: 'Eva Mrázová', lock: 'other', score: null,
  calledAt: null, noShowAt: null, bestOf: 3,
} as unknown as RefereeMatch;

function json(status: number, body: unknown = null): Response {
  return new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function renderSheet(props: Partial<Parameters<typeof TakeoverSheet>[0]> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const handlers = { onTaken: vi.fn(), onFailed: vi.fn(), onClose: vi.fn() };
  const ui = render(
    <QueryClientProvider client={client}>
      <TakeoverSheet match={match} tableLabel="1" expired={false} {...handlers} {...props} />
    </QueryClientProvider>,
  );
  return { ...ui, ...handlers };
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('rally_referee_name', 'Dušan Hudák');
  fetchMock.mockReset();
  mockNavigate.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('SCO-004 AC2: another referee takes over a locked match at once, after a confirmation', () => {
  it('SCO-004 AC2: the confirmation shows the live-lock text; the confirm sends the version, the name and confirmed true; success hands over', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { takeover: { version: 10, match: {} } }));
    const { onTaken } = renderSheet();
    expect(screen.getByText('takeover.text')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'takeover.confirm' }));
    await vi.waitFor(() => expect(onTaken).toHaveBeenCalledTimes(1));

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/referee/matches/m1/takeover');
    expect(JSON.parse(init.body as string)).toMatchObject({ version: 9, refereeName: 'Dušan Hudák', confirmed: true });
  });

  it('SCO-004 AC2: an expired lock shows the expired text', () => {
    renderSheet({ expired: true });
    expect(screen.getByText('takeover.expired_text')).toBeTruthy();
    expect(screen.queryByText('takeover.text')).toBeNull();
  });

  it('SCO-004 AC2: a lost answer keeps the typed name; the retry is the same request id', async () => {
    fetchMock.mockResolvedValueOnce(json(503, { code: 'SERVER_BUSY' }));
    fetchMock.mockResolvedValueOnce(json(200, { takeover: { version: 10, match: {} } }));
    const { onTaken } = renderSheet();
    fireEvent.click(screen.getByRole('button', { name: 'takeover.confirm' }));
    await screen.findByText('takeover.no_answer');
    expect((screen.getByLabelText('takeover.name_label') as HTMLInputElement).value).toBe('Dušan Hudák');

    fireEvent.click(screen.getByRole('button', { name: 'takeover.retry' }));
    await vi.waitFor(() => expect(onTaken).toHaveBeenCalledTimes(1));
    const [first, second] = fetchMock.mock.calls.map(([, init]) => init as RequestInit);
    expect((first.headers as Record<string, string>)['X-Request-ID']).toBe((second.headers as Record<string, string>)['X-Request-ID']);
  });

  it('SCO-004 AC2: a 409 INVALID_STATE means the match cannot be taken: the sheet hands the text to its parent', async () => {
    fetchMock.mockResolvedValueOnce(json(409, { code: 'INVALID_STATE', match: {} }));
    const { onFailed, onTaken } = renderSheet();
    fireEvent.click(screen.getByRole('button', { name: 'takeover.confirm' }));
    await vi.waitFor(() => expect(onFailed).toHaveBeenCalledWith('takeover.not_possible'));
    expect(onTaken).not.toHaveBeenCalled();
  });

  it('SCO-004 AC2: a stale version is said in the sheet and the sheet stays open', async () => {
    fetchMock.mockResolvedValueOnce(json(409, { code: 'STALE_VERSION', match: {} }));
    const { onFailed } = renderSheet();
    fireEvent.click(screen.getByRole('button', { name: 'takeover.confirm' }));
    await screen.findByText('takeover.stale');
    expect(onFailed).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'takeover.title' })).toBeTruthy();
  });

  it('SCO-004 AC2: a name over 40 characters is refused before anything is sent', () => {
    renderSheet();
    fireEvent.change(screen.getByLabelText('takeover.name_label'), { target: { value: 'x'.repeat(41) } });
    fireEvent.click(screen.getByRole('button', { name: 'takeover.confirm' }));
    expect(screen.getByText('start.error_name')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
