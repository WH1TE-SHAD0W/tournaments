// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import referee from '@/locales/sk/referee.json';
import { ScoringScreen } from '../ScoringScreen';
import { LiveProvider } from '@/lib/live/provider';
import { makeLiveClient } from './live-client';

// I18N-001 AC1 on the scoring screen, with the real Slovak files: the timeout uses the glossary term
// "oddychový čas" (docs/05-slovak.md), never the English "Time-out" (#1020 F3). Only the network is faked.

const mockGet = vi.fn();
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useRouter: () => ({ preloadRoute: async () => undefined, navigate: vi.fn() }),
  useBlocker: () => ({ status: 'idle' }),
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));
vi.mock('@/lib/api', () => ({
  api: { api: { referee: { matches: { $get: (...a: unknown[]) => mockGet(...a) } } } },
}));

const match = {
  id: 'm1',
  version: 3,
  status: 'in_play',
  stage: 'group',
  round: 1,
  queuePosition: 0,
  divisionName: 'Muži 18-35',
  groupName: 'Skupina A',
  playerA: { id: 'a', name: 'Jozef Horváth' },
  playerB: { id: 'b', name: 'Mária Kováčová' },
  refereeName: 'Dušan Hudák',
  lock: 'own',
  calledAt: null,
  noShowAt: null,
  bestOf: 3,
  score: { currentSet: 1, pointsA: 3, pointsB: 2, setsA: 0, setsB: 0, lastTapSeq: 5 },
};

beforeEach(() => {
  mockGet.mockReset();
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('I18N-001 AC1: the scoring screen says "oddychový čas"', () => {
  it('I18N-001 AC1: the timeout button reads "Oddychový čas" and the screen shows no "Time-out"', async () => {
    mockGet.mockResolvedValue({
      json: async () => ({
        serverTime: new Date().toISOString(),
        tables: [{ id: 't1', label: '1', status: 'in_play', matches: [match] }],
        rest: [],
      }),
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const live = makeLiveClient(client);
    render(
      <QueryClientProvider client={client}>
        <LiveProvider client={live.client}>
          <ScoringScreen matchId="m1" />
        </LiveProvider>
      </QueryClientProvider>,
    );
    // One timeout button per player (SCO-009 item 1).
    expect(await screen.findAllByRole('button', { name: /^Oddychový čas: (Jozef Horváth|Mária Kováčová)$/ })).toHaveLength(2);
    expect(document.body.textContent ?? '').not.toMatch(/time-?out/i);
  });

  it('I18N-001 AC1: no timeout text in the referee file uses the English "time-out"', () => {
    const texts = Object.values(referee.timeout);
    expect(texts.filter((text) => /time-?out/i.test(text))).toEqual([]);
    expect(referee.timeout.title).toBe('Oddychový čas');
    expect(referee.timeout.cancel).toBe('Ukončiť oddychový čas');
  });
});
