// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MatchPlaceholder } from '../MatchPlaceholder';
import { LiveProvider } from '@/lib/live/provider';
import { makeLiveClient } from './live-client';

const mockGet = vi.fn();
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
vi.mock('@/lib/api', () => ({
  api: { api: { referee: { matches: { $get: (...a: unknown[]) => mockGet(...a), ':id': { start: { $post: vi.fn() } } } } } },
}));
const stableT = (key: string, options?: Record<string, unknown>) => (options ? `${key}${JSON.stringify(options)}` : key);
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: stableT }) }));

const match = (over: Record<string, unknown> = {}) => ({
  id: 'm1', version: 3, status: 'called', stage: 'group', round: 1, queuePosition: 0, divisionName: 'Muži 18-35', groupName: 'Skupina A',
  playerA: { id: 'a', name: 'Jozef Horváth' }, playerB: { id: 'b', name: 'Mária Kováčová' }, refereeName: null, lock: 'none', score: null, ...over,
});

function renderPlaceholder(matches: unknown[]) {
  mockGet.mockResolvedValue({ json: async () => ({ tables: [{ id: 't1', label: '1', status: 'free', matches }], rest: [] }) });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const live = makeLiveClient(client);
  return render(
    <QueryClientProvider client={client}>
      <LiveProvider client={live.client}><MatchPlaceholder matchId="m1" /></LiveProvider>
    </QueryClientProvider>,
  );
}

describe('SCO-003: the match placeholder says only what is true', () => {
  afterEach(() => cleanup());

  it('SCO-003 AC3: a match in play is shown as in play, with the referee and the score line', async () => {
    renderPlaceholder([match({ status: 'in_play', lock: 'other', refereeName: 'Dušan Hudák', score: { currentSet: 1, pointsA: 2, pointsB: 1, setsA: 0, setsB: 0 } })]);
    expect(await screen.findByText('match.live')).toBeTruthy();
    expect(screen.getByText('match.referee_line{"name":"Dušan Hudák"}')).toBeTruthy();
    expect(screen.getByText('match.no_scoring_yet')).toBeTruthy();
  });

  it('SCO-003 AC3: a called match is not shown as in play; it says the match has not started', async () => {
    renderPlaceholder([match({ status: 'called' })]);
    expect(await screen.findByText('list.status_called')).toBeTruthy();
    expect(screen.queryByText('match.live')).toBeNull();
    expect(screen.getByText('match.not_started')).toBeTruthy();
  });

  it('SCO-003 AC3: a queued match is shown as queued, never as in play', async () => {
    renderPlaceholder([match({ status: 'scheduled', queuePosition: 2 })]);
    expect(await screen.findByText('list.status_scheduled')).toBeTruthy();
    expect(screen.queryByText('match.live')).toBeNull();
  });

  it('SCO-003 AC3: a match that is not in the list (finished, or gone) says so', async () => {
    renderPlaceholder([]);
    expect(await screen.findByText('match.not_found')).toBeTruthy();
  });
});
