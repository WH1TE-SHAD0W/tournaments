// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from '@tanstack/react-router';
import { RefereeMatchList } from '../MatchList';
import { RefereePinScreen } from '../pin';
import { LiveProvider } from '@/lib/live/provider';
import { RpcError } from '@/lib/rpc';
import { makeLiveClient } from './live-client';

// The real router with the two referee routes, the real PIN screen and the real list. Only the network is faked:
// the match list answers 401 until the PIN is entered, and the sign-in answers 200.
const mockGet = vi.fn();
vi.mock('@/lib/api', () => ({
  api: { api: { referee: { matches: { $get: (...a: unknown[]) => mockGet(...a), ':id': { start: { $post: vi.fn() } } } } } },
}));
const stableT = (key: string, options?: Record<string, unknown>) => (options ? `${key}${JSON.stringify(options)}` : key);
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: stableT }) }));

const list = {
  tables: [{ id: 't1', label: '1', status: 'free', matches: [{
    id: 'm1', version: 3, status: 'called', stage: 'group', round: 1, queuePosition: 0, divisionName: 'Muži 18-35', groupName: 'Skupina A',
    playerA: { id: 'a', name: 'Jozef Horváth' }, playerB: { id: 'b', name: 'Mária Kováčová' }, refereeName: null, lock: 'none', score: null,
  }] }],
  rest: [],
};

describe('SCO-002 AC1: the list, a PIN change, the PIN again, the list', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/api/referee/t/t1/signin')) return new Response('{}', { status: 200 });
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
  });

  it('SCO-002 AC1: after a PIN change the list goes to the PIN page once (replacing the entry), and the correct PIN lands on the list again', async () => {
    // The list is open with data; the PIN is changed, so its next fetch answers 401; the correct PIN is entered after.
    mockGet.mockResolvedValue({ json: async () => list });

    const rootRoute = createRootRoute({ component: Outlet });
    const listRoute = createRoute({ getParentRoute: () => rootRoute, path: '/t/$tournamentId/referee', component: RefereeMatchList });
    const pinRoute = createRoute({ getParentRoute: () => rootRoute, path: '/t/$tournamentId/referee/pin', component: RefereePinScreen });
    // #1030: the referee site of tournament t1; the page's tournament is read from the address, as in the browser.
    window.history.replaceState(null, '', '/t/t1/referee');
    const router = createRouter({
      routeTree: rootRoute.addChildren([listRoute, pinRoute]),
      history: createMemoryHistory({ initialEntries: ['/t/t1/referee'] }),
    });
    const visits: string[] = [];
    router.subscribe('onResolved', (e) => { visits.push(e.toLocation.pathname); });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const live = makeLiveClient(queryClient);
    render(
      <QueryClientProvider client={queryClient}>
        <LiveProvider client={live.client}>
          <RouterProvider router={router} />
        </LiveProvider>
      </QueryClientProvider>,
    );
    await screen.findByText(/Jozef Horváth/);

    // The PIN changed: the next answer is 401, so the list sends the referee to the PIN page.
    mockGet.mockRejectedValueOnce(new RpcError(401, 'UNAUTHORIZED'));
    await queryClient.invalidateQueries({ queryKey: ['referee', 'matches'] });
    await waitFor(() => expect(router.state.location.pathname).toBe('/t/t1/referee/pin'));
    expect(queryClient.getQueryData(['referee', 'matches'])).toBeUndefined();

    // The correct PIN: the sign-in is sent and the router goes back to the list.
    fireEvent.change(document.getElementById('ref-pin')!, { target: { value: '1234' } });
    fireEvent.click(screen.getByRole('button', { name: /pin\.submit/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/t/t1/referee'));
    expect(fetchMock).toHaveBeenCalledWith('/api/referee/t/t1/signin', expect.objectContaining({ method: 'POST' }));
    await screen.findByText(/Jozef Horváth/);

    // It stays on the list: no second trip to the PIN page. The visits are the list, the PIN page, the list.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(router.state.location.pathname).toBe('/t/t1/referee');
    expect(visits).toEqual(['/t/t1/referee', '/t/t1/referee/pin', '/t/t1/referee']);
  });
});
