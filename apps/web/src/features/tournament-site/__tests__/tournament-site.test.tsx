// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryHistory, createRouter } from '@tanstack/react-router';
import { routeTree } from '@/routeTree.gen';
import { router as appRouter } from '@/router';
import { NotFoundScreen } from '../NotFoundScreen';
import '@/lib/i18n';

// DSH-010 and ADM-013 item 4 (#1030): the real route tree, with the browser's `fetch` faked. Tournament `t-archived`
// exists (archived, ADM-012 item 1), `t-deleted` is answered 404 like an unknown or deleted id.
const requests: string[] = [];

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

beforeEach(() => {
  requests.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const path = new URL(url, 'http://localhost').pathname;
    requests.push(path);
    if (path === '/api/public/tournaments/t-archived') {
      return json({ id: 't-archived', name: 'Vianočný turnaj', date: '2026-12-29', venue: 'Bratislava', status: 'archived' });
    }
    if (path.startsWith('/api/public/tournaments/')) return json({ error: 'NOT_FOUND' }, 404);
    return json({ error: 'NOT_FOUND' }, 404);
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

function renderAt(path: string) {
  // The page's tournament is read from the address, as in the browser (lib/tournament-path.ts).
  window.history.replaceState(null, '', path);
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
    defaultNotFoundComponent: NotFoundScreen,
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
  return router;
}

describe('DSH-010: an unknown tournament shows a not-found screen', () => {
  it('DSH-010 AC1: a page of an unknown or deleted tournament shows only the not-found screen', async () => {
    renderAt('/t/t-deleted/tables');
    expect(await screen.findByRole('heading', { name: 'Turnaj sa nenašiel' })).toBeTruthy();
    // It reveals nothing else: no tabs, no tournament header, and no call to the tournament's own endpoints.
    expect(screen.queryByRole('navigation', { name: 'Pohľady prehľadu' })).toBeNull();
    expect(requests).toEqual(['/api/public/tournaments/t-deleted']);
  });

  it('DSH-010 AC1: the referee and registration pages of an unknown tournament show it too', async () => {
    renderAt('/t/t-deleted/referee/pin');
    expect(await screen.findByRole('heading', { name: 'Turnaj sa nenašiel' })).toBeTruthy();
    expect(screen.queryByLabelText(/PIN/)).toBeNull();
    cleanup();
    renderAt('/t/t-deleted/register?t=test-key-not-real');
    expect(await screen.findByRole('heading', { name: 'Turnaj sa nenašiel' })).toBeTruthy();
  });

  it('DSH-010 AC1: an id the server can never accept is not found without a request', async () => {
    renderAt('/t/%3Cscript%3E/tables');
    expect(await screen.findByRole('heading', { name: 'Turnaj sa nenašiel' })).toBeTruthy();
    expect(requests.filter((p) => p.startsWith('/api/public/tournaments/'))).toEqual([]);
  });

  it('DSH-010 AC2: an archived tournament is not "not found": its pages keep working', async () => {
    renderAt('/t/t-archived/referee/pin');
    expect(await screen.findByRole('button', { name: 'Pokračovať k stolom' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Turnaj sa nenašiel' })).toBeNull();
  });

  it('DSH-010 AC3: the not-found screen links to /turnaje', async () => {
    renderAt('/t/t-deleted/tv');
    const link = await screen.findByRole('link', { name: 'Zoznam turnajov' });
    expect(link.getAttribute('href')).toBe('/turnaje');
  });
});

describe('ADM-013 item 4: the old routes without a tournament show the not-found screen', () => {
  it.each(['/tv', '/register?t=test-key-not-real', '/player?token=tok_synthetic_0000', '/tables', '/matches', '/groups', '/playoffs', '/player-view', '/referee', '/referee/pin'])(
    'ADM-013 AC4: %s shows the not-found screen and is not redirected',
    async (path) => {
      const router = renderAt(path);
      expect(await screen.findByRole('heading', { name: 'Turnaj sa nenašiel' })).toBeTruthy();
      expect(router.state.location.href).toBe(path);
      // The old address calls no endpoint: nothing about any tournament is fetched for it.
      expect(requests).toEqual([]);
    },
  );

  it('ADM-013 AC4: the app router shows the not-found screen for every address that is no page', () => {
    expect(appRouter.options.defaultNotFoundComponent).toBe(NotFoundScreen);
  });
});
