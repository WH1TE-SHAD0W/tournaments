// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import { LiveProvider } from '@/lib/live/provider';
import { TvScreen } from '../TvScreen';
import { fakeLiveClient, okJson } from '../../dashboard/__tests__/tab-helpers';
import '@/lib/i18n';

const tablesGet = vi.fn();
const standingsGet = vi.fn();
const tournamentGet = vi.fn();
const bracketGet = vi.fn();

vi.mock('@/lib/api', () => ({
  api: {
    api: {
      public: {
        tables: { $get: (...args: unknown[]) => tablesGet(...args) },
        standings: { $get: (...args: unknown[]) => standingsGet(...args) },
        tournament: { $get: (...args: unknown[]) => tournamentGet(...args) },
        bracket: { $get: (...args: unknown[]) => bracketGet(...args) },
      },
    },
  },
}));

/** `/tv` with the real screen and a stand-in for the dashboard's Tables tab (the real tab is covered in PublicShell.test.tsx). */
function renderTvRoute() {
  const root = createRootRoute({ component: () => <Outlet /> });
  // #1030: the TV page of one tournament; its tournament is read from the address, as in the browser.
  window.history.replaceState(null, '', '/t/t1/tv');
  const tv = createRoute({ getParentRoute: () => root, path: '/t/$tournamentId/tv', component: () => <TvScreen /> });
  const tablesTab = createRoute({ getParentRoute: () => root, path: '/t/$tournamentId/tables', component: () => <p>dashboard tables tab</p> });
  const router = createRouter({
    routeTree: root.addChildren([tv, tablesTab]),
    history: createMemoryHistory({ initialEntries: ['/t/t1/tv'] }),
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <LiveProvider client={fakeLiveClient().client}>
        <RouterProvider router={router as never} />
      </LiveProvider>
    </QueryClientProvider>,
  );
  return router;
}

beforeEach(() => {
  tablesGet.mockReset().mockResolvedValue(okJson({ tables: [] }));
  standingsGet.mockReset().mockResolvedValue(okJson({ divisions: [] }));
  bracketGet.mockReset().mockResolvedValue(okJson({ divisions: [] }));
  tournamentGet.mockReset().mockResolvedValue(
    okJson({ name: 'Rally — Slovenský pohár', date: '2026-12-29', venue: 'Bratislava', divisions: [] }),
  );
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

describe('DSH-007 AC1: the TV footer leads back to the dashboard (#1000)', () => {
  it('DSH-007 AC1: "Späť na turnaj" opens the public Tables tab', async () => {
    const router = renderTvRoute();
    const exit = await screen.findByRole('link', { name: 'Späť na turnaj' });
    expect(exit.closest('footer')).not.toBeNull();
    fireEvent.click(exit);
    expect(await screen.findByText('dashboard tables tab')).toBeTruthy();
    expect(router.state.location.pathname).toBe('/t/t1/tables');
  });
});
