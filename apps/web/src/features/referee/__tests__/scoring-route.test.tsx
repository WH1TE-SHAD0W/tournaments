// @vitest-environment jsdom
import type { ReactElement } from 'react';
import { describe, it, expect, afterEach, vi, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LiveProvider } from '@/lib/live/provider';
import { makeLiveClient } from './live-client';
import { Route } from '../../../routes/t.$tournamentId.referee.match.$id';

// The route file is mounted through its real component; only the router's own hooks are replaced.
const routeParams = vi.hoisted(() => ({ id: 'm1' }));
const mockGet = vi.hoisted(() => vi.fn());
vi.mock('@tanstack/react-router', async () => {
  const React = await import('react');
  return {
    createFileRoute: () => (options: object) => ({ ...options, useParams: () => ({ id: routeParams.id }) }),
    // The router plugin splits the component into a lazy module (autoCodeSplitting): load it as the router does.
    lazyRouteComponent: (loader: () => Promise<Record<string, unknown>>, exportName = 'default') =>
      function LazyRoute(props: object) {
        const [Loaded, setLoaded] = React.useState<null | (() => unknown)>(null);
        React.useEffect(() => {
          void loader().then((mod) => setLoaded(() => (mod[exportName] ?? mod.SplitComponent ?? mod.default) as () => unknown));
        }, []);
        return Loaded ? React.createElement(Loaded as React.FunctionComponent, props) : null;
      },
    useNavigate: () => vi.fn(),
    useRouter: () => ({ preloadRoute: async () => undefined, navigate: vi.fn() }),
    useBlocker: () => ({ status: 'idle' }),
    Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
  };
});
vi.mock('@/lib/api', () => ({
  api: { api: { referee: { matches: { $get: (...a: unknown[]) => mockGet(...a) } } } },
}));
const stableT = (key: string, options?: Record<string, unknown>) => (options ? `${key}${JSON.stringify(options)}` : key);
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: stableT }) }));

// Synthetic players from docs/05-slovak.md.
const match = (over: Record<string, unknown> = {}) => ({
  id: 'm1', version: 3, status: 'in_play', stage: 'group', round: 1, queuePosition: 0, divisionName: 'Muži 18-35', groupName: 'Skupina A',
  playerA: { id: 'a', name: 'Jozef Horváth' }, playerB: { id: 'b', name: 'Mária Kováčová' }, refereeName: 'Dušan Hudák', lock: 'own',
  calledAt: null, noShowAt: null, bestOf: 3,
  score: { currentSet: 1, pointsA: 3, pointsB: 2, setsA: 0, setsB: 0, lastTapSeq: 5 }, ...over,
});
const otherMatch = match({
  id: 'm2',
  playerA: { id: 'c', name: 'Tomáš Baláž' },
  playerB: { id: 'd', name: 'Zuzana Kollárová' },
  score: { currentSet: 1, pointsA: 0, pointsB: 0, setsA: 0, setsB: 0, lastTapSeq: 0 },
});

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  mockGet.mockReset();
  routeParams.id = 'm1';
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('SCO-005 AC1: the scoring route gives each match its own screen', () => {
  it('SCO-005 AC1: another match in the route is a new screen with its own score; a tap waiting on the first match is not carried over', async () => {
    // The first tap's answer never comes, so it is still waiting when the route changes to the other match.
    fetchMock.mockReturnValue(new Promise(() => undefined));
    mockGet.mockResolvedValue({ json: async () => ({ tables: [{ id: 't1', label: '1', status: 'in_play', matches: [match(), otherMatch] }], rest: [] }) });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const live = makeLiveClient(client);
    const Page = (Route as unknown as { component: () => ReactElement }).component;
    // A new element each time: React skips a re-render of the same element object.
    const tree = () => (
      <QueryClientProvider client={client}>
        <LiveProvider client={live.client}>
          <Page />
        </LiveProvider>
      </QueryClientProvider>
    );
    const view = render(tree());
    fireEvent.click(await screen.findByRole('button', { name: /panel_label.*Jozef Horváth/ }, { timeout: 3000 }));
    expect(await screen.findByText('score.pending{"count":1}')).toBeTruthy();

    routeParams.id = 'm2';
    view.rerender(tree());

    expect(await screen.findByRole('button', { name: /panel_label.*Tomáš Baláž/ })).toBeTruthy();
    expect(screen.queryByText('score.pending{"count":1}')).toBeNull();
    expect((screen.getByRole('button', { name: /panel_label.*Tomáš Baláž/ }) as HTMLButtonElement).textContent).toContain('0');
    // Only the first match's tap went to the server: the other match sends nothing.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/referee/matches/m1/tap');
  });
});
