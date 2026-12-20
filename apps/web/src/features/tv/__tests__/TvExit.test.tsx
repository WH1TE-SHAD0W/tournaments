// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { fullscreenSupported } from '../fullscreen';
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

/** A stand-in for the browser's Fullscreen API on jsdom's document, which has none; removed after each test. */
function fakeFullscreen() {
  let element: Element | null = null;
  const change = () => document.dispatchEvent(new Event('fullscreenchange'));
  const request = vi.fn(async () => {
    element = document.documentElement;
    change();
  });
  const exit = vi.fn(async () => {
    element = null;
    change();
  });
  Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, get: () => true });
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => element });
  Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exit });
  Object.defineProperty(document.documentElement, 'requestFullscreen', { configurable: true, value: request });
  return {
    request,
    exit,
    /** The viewer presses Esc: the browser leaves fullscreen by itself. */
    escape: () => {
      element = null;
      change();
    },
    restore: () => {
      for (const key of ['fullscreenEnabled', 'fullscreenElement', 'exitFullscreen'] as const) delete (document as unknown as Record<string, unknown>)[key];
      delete (document.documentElement as unknown as Record<string, unknown>).requestFullscreen;
    },
  };
}

describe('DSH-007 AC1 (#1310): the fullscreen toggle in the TV footer', () => {
  it('DSH-007 AC1: Default: the toggle sits in the footer beside the exit link and enters, then leaves fullscreen', async () => {
    const fs = fakeFullscreen();
    try {
      renderTvRoute();
      const toggle = await screen.findByRole('button', { name: 'Na celú obrazovku' });
      expect(toggle.closest('footer')).not.toBeNull();
      expect(toggle.nextElementSibling?.getAttribute('href')).toBe('/t/t1/tables');
      expect(toggle.getAttribute('aria-pressed')).toBe('false');
      await act(async () => fireEvent.click(toggle));
      expect(fs.request).toHaveBeenCalledTimes(1);
      const leave = await screen.findByRole('button', { name: 'Zrušiť celú obrazovku' });
      expect(leave.getAttribute('aria-pressed')).toBe('true');
      await act(async () => fireEvent.click(leave));
      expect(fs.exit).toHaveBeenCalledTimes(1);
      expect(await screen.findByRole('button', { name: 'Na celú obrazovku' })).toBeTruthy();
    } finally {
      fs.restore();
    }
  });

  it('DSH-007 AC1: Default: leaving with Esc puts the label back, as it follows the real fullscreen state', async () => {
    const fs = fakeFullscreen();
    try {
      renderTvRoute();
      await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Na celú obrazovku' })));
      await screen.findByRole('button', { name: 'Zrušiť celú obrazovku' });
      act(() => fs.escape());
      expect(await screen.findByRole('button', { name: 'Na celú obrazovku' })).toBeTruthy();
      expect(fs.exit).not.toHaveBeenCalled();
    } finally {
      fs.restore();
    }
  });

  it('DSH-007 AC1: Default: a browser without fullscreen support shows no toggle, only the exit link', async () => {
    renderTvRoute();
    expect(await screen.findByRole('link', { name: 'Späť na turnaj' })).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(fullscreenSupported(document as never)).toBe(false);
  });
});
