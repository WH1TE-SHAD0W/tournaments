// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useTimeout, TIMEOUT_TICK_MS } from '../use-timeout';
import { TimeoutCountdown } from '../TimeoutCountdown';
import { recordServerTime, resetServerClock } from '../server-clock';

// SCO-009 AC1, AC2: the one-minute timeout and its full-screen countdown. Fetch is faked; the real server is covered by
// the server's own tests. The countdown reads the server clock; the end time is the server's (`timeoutEndsAt`).

const stableT = (key: string, options?: Record<string, unknown>) => (options ? `${key}${JSON.stringify(options)}` : key);
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: stableT }) }));
const mockNavigate = vi.fn();
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => mockNavigate }));

const fetchMock = vi.fn();
const seqUsed = vi.fn();

function json(status: number, body: unknown = null): Response {
  return new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function Harness({ nextSeq = 3, idle = true }: { nextSeq?: number; idle?: boolean }) {
  const tmo = useTimeout({ matchId: 'm1', version: 4, nextSeq, idle, seqUsed });
  return (
    <div>
      <button type="button" onClick={tmo.start}>timeout.open</button>
      {tmo.running && tmo.endsAt && (
        <TimeoutCountdown
          endsAt={tmo.endsAt}
          busy={tmo.busy}
          error={tmo.error}
          canRetry={tmo.canRetry}
          onCancel={tmo.cancel}
          onRetry={tmo.retry}
          onExpired={tmo.expire}
        />
      )}
      {tmo.error && !tmo.running && <p role="alert">{`err:${tmo.error}`}</p>}
    </div>
  );
}

function renderHarness(props: { nextSeq?: number; idle?: boolean } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <Harness {...props} />
    </QueryClientProvider>,
  );
}

const T0 = new Date('2026-12-29T10:00:00.000Z');

beforeEach(() => {
  fetchMock.mockReset();
  seqUsed.mockReset();
  mockNavigate.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  resetServerClock();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  resetServerClock();
});

describe('SCO-009 AC1: the timeout starts a one-minute countdown shown full-screen', () => {
  it('SCO-009 AC1: the start sends the next sequence number and the version; the countdown shows one minute from the server end time', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    const endsAt = new Date(T0.getTime() + 60_000).toISOString();
    fetchMock.mockResolvedValueOnce(json(200, { timeout: { seq: 3, timeoutEndsAt: endsAt } }));
    renderHarness();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'timeout.open' }));
    });

    expect(screen.getByRole('dialog', { name: 'timeout.title' })).toBeTruthy();
    expect(screen.getByTestId('timeout-clock').textContent).toBe('01:00');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/referee/matches/m1/timeout/start');
    expect(JSON.parse(init.body as string)).toMatchObject({ version: 4, seq: 3 });
    expect(seqUsed).toHaveBeenCalledWith(3);
  });

  it('SCO-009 AC1: the countdown runs down on the server clock and returns to scoring when it runs out', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    const endsAt = new Date(T0.getTime() + 60_000).toISOString();
    fetchMock.mockResolvedValueOnce(json(200, { timeout: { seq: 3, timeoutEndsAt: endsAt } }));
    renderHarness();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'timeout.open' }));
    });

    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getByTestId('timeout-clock').textContent).toBe('00:50');

    await act(async () => {
      vi.advanceTimersByTime(50_000 + TIMEOUT_TICK_MS);
    });
    expect(screen.queryByRole('dialog', { name: 'timeout.title' })).toBeNull();
  });

  it('SCO-009 AC1: the countdown uses the server clock offset, not the phone clock', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    // The phone is 5 minutes behind the server: the server says 10:05, the phone says 10:00.
    recordServerTime(new Date(T0.getTime() + 5 * 60_000).toISOString(), T0.getTime(), T0.getTime());
    const endsAt = new Date(T0.getTime() + 5 * 60_000 + 30_000).toISOString();
    fetchMock.mockResolvedValueOnce(json(200, { timeout: { seq: 3, timeoutEndsAt: endsAt } }));
    renderHarness();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'timeout.open' }));
    });
    expect(screen.getByTestId('timeout-clock').textContent).toBe('00:30');
  });

  it('SCO-009 AC1: a start is not sent while a tap or another action is out', () => {
    renderHarness({ idle: false });
    fireEvent.click(screen.getByRole('button', { name: 'timeout.open' }));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('SCO-009 AC2: the countdown can be cancelled early', () => {
  it('SCO-009 AC2: the cancel sends the next sequence number and closes the countdown', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    const endsAt = new Date(T0.getTime() + 60_000).toISOString();
    fetchMock.mockResolvedValueOnce(json(200, { timeout: { seq: 3, timeoutEndsAt: endsAt } }));
    fetchMock.mockResolvedValueOnce(json(200, { timeout: { seq: 4, timeoutEndsAt: null } }));
    renderHarness({ nextSeq: 4 });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'timeout.open' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'timeout.cancel' }));
    });

    expect(screen.queryByRole('dialog', { name: 'timeout.title' })).toBeNull();
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toBe('/api/referee/matches/m1/timeout/cancel');
    expect(JSON.parse(init.body as string)).toMatchObject({ version: 4, seq: 4 });
    expect(seqUsed).toHaveBeenLastCalledWith(4);
  });

  it('SCO-009 AC2: a cancel with nothing to cancel (409 INVALID_STATE) says so and changes nothing else', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    const endsAt = new Date(T0.getTime() + 60_000).toISOString();
    fetchMock.mockResolvedValueOnce(json(200, { timeout: { seq: 3, timeoutEndsAt: endsAt } }));
    fetchMock.mockResolvedValueOnce(json(409, { code: 'INVALID_STATE', match: { live: { timeoutEnd: null } } }));
    renderHarness();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'timeout.open' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'timeout.cancel' }));
    });
    expect(screen.getByRole('alert').textContent).toBe('err:nothing_to_cancel');
  });

  it('SCO-009 AC2: a second start while one runs (409 INVALID_STATE) shows the running countdown, not a second one', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    const running = new Date(T0.getTime() + 40_000).toISOString();
    fetchMock.mockResolvedValueOnce(json(409, { code: 'INVALID_STATE', match: { live: { timeoutEnd: running } } }));
    renderHarness();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'timeout.open' }));
    });
    expect(screen.getByTestId('timeout-clock').textContent).toBe('00:40');
    expect(screen.getByRole('alert').textContent).toBe('timeout.already_running');
  });

  it('SCO-009 AC2: a lost answer keeps the cancel choice; the retry carries the same request id and sequence number', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    const endsAt = new Date(T0.getTime() + 60_000).toISOString();
    fetchMock.mockResolvedValueOnce(json(200, { timeout: { seq: 3, timeoutEndsAt: endsAt } }));
    fetchMock.mockResolvedValueOnce(json(503, { code: 'SERVER_BUSY' }));
    fetchMock.mockResolvedValueOnce(json(200, { timeout: { seq: 4, timeoutEndsAt: null } }));
    renderHarness({ nextSeq: 4 });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'timeout.open' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'timeout.cancel' }));
    });
    expect(screen.getByRole('alert').textContent).toBe('timeout.no_answer');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'timeout.retry' }));
    });

    expect(screen.queryByRole('dialog', { name: 'timeout.title' })).toBeNull();
    const [, first] = fetchMock.mock.calls[1] as [string, RequestInit];
    const [, second] = fetchMock.mock.calls[2] as [string, RequestInit];
    expect((first.headers as Record<string, string>)['X-Request-ID']).toBe((second.headers as Record<string, string>)['X-Request-ID']);
    expect(JSON.parse(second.body as string)).toMatchObject({ seq: 4 });
  });

  it('SCO-009 AC2: a stale version is said and the countdown stays open', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    const endsAt = new Date(T0.getTime() + 60_000).toISOString();
    fetchMock.mockResolvedValueOnce(json(200, { timeout: { seq: 3, timeoutEndsAt: endsAt } }));
    fetchMock.mockResolvedValueOnce(json(409, { code: 'STALE_VERSION', match: {} }));
    renderHarness();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'timeout.open' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'timeout.cancel' }));
    });
    expect(screen.getByRole('alert').textContent).toBe('timeout.stale');
    expect(screen.getByRole('dialog', { name: 'timeout.title' })).toBeTruthy();
  });
});
