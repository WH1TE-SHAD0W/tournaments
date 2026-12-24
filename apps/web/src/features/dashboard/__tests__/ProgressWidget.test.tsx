// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProgressWidget } from '../ProgressWidget';
import { PROGRESS_RELOAD_MS, progressPercent, type Progress } from '../progress';
import '@/lib/i18n';

const progressMock = vi.fn();
let reload: () => void = () => undefined;

vi.mock('@/lib/api', () => ({
  api: { api: { public: { t: { ':tournamentId': { progress: { $get: (...args: unknown[]) => progressMock(...args) } } } } } },
}));
vi.mock('../usePublicLive', () => ({
  usePublicLive: (fn: () => void) => {
    reload = fn;
    return new Map();
  },
}));

const base: Progress = { presentPlayers: 70, playingPlayers: 64, playedMatches: 45, totalMatches: 120, playoffsPending: false };

function answer(progress: Partial<Progress>) {
  return { ok: true, json: async () => ({ ...base, ...progress }) } as unknown as Response;
}

let client: QueryClient;
function renderWidget() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ProgressWidget />
    </QueryClientProvider>,
  );
}

const number = (label: string) => screen.getByText(label, { selector: 'dt' }).nextElementSibling?.textContent;

beforeEach(() => {
  window.history.replaceState(null, '', '/t/t1/tables');
  progressMock.mockReset();
});
afterEach(() => {
  cleanup();
  client.clear();
});

describe('DSH-016: the progress widget', () => {
  it('DSH-016 AC1: shows the four numbers and the bar with its percentage, named and valued for a screen reader', async () => {
    progressMock.mockResolvedValue(answer({}));
    renderWidget();
    const bar = await screen.findByRole('progressbar', { name: 'Priebeh turnaja' });
    expect([number('Prítomní'), number('Hrajú'), number('Odohrané zápasy'), number('Zápasy spolu')]).toEqual(['70', '64', '45', '120']);
    expect(bar.getAttribute('aria-valuenow')).toBe('37');
    expect(bar.getAttribute('aria-valuetext')).toBe('45 z 120 zápasov, 37 %');
    expect(progressMock).toHaveBeenCalledWith({ param: { tournamentId: 't1' } }, expect.anything());
  });

  it('DSH-016 AC1: 119 of 120 is 99 %, never 100 %; everything played is 100 %', async () => {
    expect(progressPercent(119, 120)).toBe(99);
    progressMock.mockResolvedValue(answer({ playedMatches: 120 }));
    renderWidget();
    expect((await screen.findByRole('progressbar')).getAttribute('aria-valuenow')).toBe('100');
  });

  it('DSH-016 AC5: with no match it says "Zápasy ešte nezačali" in place of the bar, with the player numbers', async () => {
    progressMock.mockResolvedValue(answer({ playingPlayers: 0, playedMatches: 0, totalMatches: 0 }));
    renderWidget();
    expect(await screen.findByText('Zápasy ešte nezačali')).toBeTruthy();
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByText('%')).toBeNull();
    expect(number('Prítomní')).toBe('70');
  });

  it('DSH-016 AC4: the note shows while playoff matches are to come, and the bar moves back when the bracket is confirmed', async () => {
    progressMock.mockResolvedValue(answer({ playedMatches: 90, totalMatches: 90, playoffsPending: true }));
    renderWidget();
    expect(await screen.findByText('Play-off zápasy pribudnú po skupinách')).toBeTruthy();
    progressMock.mockResolvedValue(answer({ playedMatches: 90, totalMatches: 120 }));
    await act(async () => reload());
    await waitFor(() => expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('75'));
    expect(screen.queryByText('Play-off zápasy pribudnú po skupinách')).toBeNull();
  });

  it('DSH-016 AC6: reads again on a live event (a match ended, corrected or created) and at most a minute later for the players', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      progressMock.mockResolvedValue(answer({}));
      renderWidget();
      await screen.findByRole('progressbar');
      progressMock.mockResolvedValue(answer({ playedMatches: 46 }));
      await act(async () => reload());
      await waitFor(() => expect(number('Odohrané zápasy')).toBe('46'));
      expect(PROGRESS_RELOAD_MS).toBeLessThanOrEqual(60_000);
      progressMock.mockResolvedValue(answer({ presentPlayers: 71 }));
      await act(async () => vi.advanceTimersByTimeAsync(PROGRESS_RELOAD_MS));
      await waitFor(() => expect(number('Prítomní')).toBe('71'));
    } finally {
      vi.useRealTimers();
    }
  });

  it('DSH-016 AC1: a failed read is not shown before the first numbers and keeps the last ones after', async () => {
    progressMock.mockResolvedValue({ ok: false } as Response);
    const first = renderWidget();
    await waitFor(() => expect(client.getQueryCache().getAll()[0]?.state.status).toBe('error'));
    expect(first.container.innerHTML).toBe('');
    progressMock.mockResolvedValue(answer({}));
    await act(async () => reload());
    await screen.findByRole('progressbar');
    progressMock.mockRejectedValue(new Error('offline'));
    await act(async () => reload());
    await waitFor(() => expect(client.getQueryCache().getAll()[0]?.state.status).toBe('error'));
    expect(within(screen.getByRole('region', { name: 'PRIEBEH TURNAJA' })).getByText('45')).toBeTruthy();
  });
});
