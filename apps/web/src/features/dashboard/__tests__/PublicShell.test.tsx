// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, renderHook, screen, waitFor, within, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import type { LiveClient, LiveConnectionState } from '@/lib/live';
import { LiveProvider } from '@/lib/live/provider';
import { PublicShell } from '../PublicShell';
import { ConnectionBadge } from '../ConnectionBadge';
import { useTournament } from '../useTournament';
import { THEME_STORAGE_KEY, applyStoredTheme } from '@/lib/theme';
import { MatchesTab, PlayerViewTab, PlayoffsTab, GroupsTab, TablesTab } from '../tabs';
import '@/lib/i18n';

const fetchMock = vi.fn();
const bracketMock = vi.fn();
const tablesMock = vi.fn();
const adminSessionMock = vi.fn();

vi.mock('@/lib/api', () => ({
  api: {
    api: {
      public: {
        tournament: {
          $get: (...args: unknown[]) => fetchMock(...args),
        },
        bracket: { $get: (...args: unknown[]) => bracketMock(...args) },
        tables: { $get: (...args: unknown[]) => tablesMock(...args) },
      },
    },
  },
}));

vi.mock('../../admin/auth-api', () => ({ hasSession: () => adminSessionMock() }));

function okJson(body: unknown) {
  return { ok: true, json: async () => body } as unknown as Response;
}

/** A router with the public layout and the five tab routes (the real routes are checked on the real server). */
function makeRouter(path: string) {
  const root = createRootRoute({ component: () => <Outlet /> });
  // #1030: the site of one tournament, `/t/<id>/…`, as in the app's route tree.
  const site = createRoute({ getParentRoute: () => root, path: '/t/$tournamentId', component: () => <Outlet /> });
  const publicLayout = createRoute({ getParentRoute: () => site, id: '_public', component: PublicShell });
  const tabs = [
    { path: '/tables', component: TablesTab },
    { path: '/matches', component: MatchesTab },
    { path: '/groups', component: GroupsTab },
    { path: '/playoffs', component: PlayoffsTab },
    { path: '/player-view', component: PlayerViewTab },
  ].map((tab) => createRoute({ getParentRoute: () => publicLayout, path: tab.path, component: tab.component }));
  const tree = root.addChildren([site.addChildren([publicLayout.addChildren(tabs)])]);
  return createRouter({ routeTree: tree, history: createMemoryHistory({ initialEntries: [path] }) });
}

function renderShell(tab = '/tables') {
  const path = `/t/t1${tab}`;
  // The page's tournament is read from the address (lib/tournament-path.ts), as in the browser.
  window.history.replaceState(null, '', path);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = makeRouter(path);
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
}

/** A socket stand-in: the badge reads only the connection state, so a fake with that state is enough. */
function fakeLiveClient() {
  let state: LiveConnectionState = { connected: false, since: 0, wanted: false };
  const listeners = new Set<() => void>();
  const client = {
    watch: () => ({ update: () => undefined, release: () => undefined }),
    tableStatus: () => 'current',
    subscribeTables: () => () => undefined,
    followedTables: () => [],
    getConnection: () => state,
    subscribeConnection: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as unknown as LiveClient;
  return {
    client,
    set(next: LiveConnectionState) {
      state = next;
      listeners.forEach((l) => l());
    },
  };
}

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(
    okJson({ name: 'Rally — Slovenský pohár', date: '2026-12-29', venue: 'Bratislava' }),
  );
  bracketMock.mockReset().mockResolvedValue(okJson({ divisions: [] }));
  tablesMock.mockReset().mockResolvedValue(okJson({ tables: [] }));
  // No session anywhere: no personal link or PIN note in this browser, and the admin check says no.
  adminSessionMock.mockReset().mockResolvedValue(false);
  localStorage.clear();
  applyStoredTheme();
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

describe('DSH-001 AC1: the public site has no login and the five tabs', () => {
  it('DSH-001 AC1: the five tabs are there in order, each a link, and the first one is open', async () => {
    renderShell('/tables');
    const tabs = within(await screen.findByRole('navigation', { name: 'Pohľady prehľadu' }));
    const links = tabs.getAllByRole('link');
    expect(links.map((a) => a.textContent)).toEqual(['Stoly', 'Zápasy', 'Skupiny', 'Play-off', 'Hráč']);
    expect(tabs.getByRole('link', { name: 'Stoly' }).getAttribute('aria-current')).toBe('page');
  });

  it('DSH-001 AC1: choosing a tab opens its route without any sign-in request', async () => {
    renderShell('/tables');
    const tabs = within(await screen.findByRole('navigation', { name: 'Pohľady prehľadu' }));
    await act(async () => {
      tabs.getByRole('link', { name: 'Play-off' }).click();
    });
    await waitFor(() => expect(tabs.getByRole('link', { name: 'Play-off' }).getAttribute('aria-current')).toBe('page'));
    expect(await screen.findByText('Pavúk zatiaľ nie je')).toBeTruthy();
    // only public reads are requested (the tournament header, the bracket, the table list): no auth, no player data
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(bracketMock).toHaveBeenCalledTimes(1);
  });
});

describe('DSH-001 AC2: the live connection is shown in the header', () => {
  it('DSH-001 AC2: a connected socket shows Synchronizované', () => {
    const live = fakeLiveClient();
    live.set({ connected: true, since: 1, wanted: true });
    render(
      <LiveProvider client={live.client}>
        <ConnectionBadge />
      </LiveProvider>,
    );
    const badge = screen.getByRole('status');
    expect(badge.getAttribute('data-state')).toBe('connected');
    expect(badge.textContent).toBe('Synchronizované');
  });

  it('DSH-001 AC2: a wanted but closed socket shows Bez spojenia, and it changes live', () => {
    const live = fakeLiveClient();
    render(
      <LiveProvider client={live.client}>
        <ConnectionBadge />
      </LiveProvider>,
    );
    expect(screen.getByRole('status').getAttribute('data-state')).toBe('idle');
    act(() => live.set({ connected: false, since: 2, wanted: true }));
    expect(screen.getByRole('status').textContent).toBe('Bez spojenia');
    act(() => live.set({ connected: true, since: 3, wanted: true }));
    expect(screen.getByRole('status').textContent).toBe('Synchronizované');
  });
});

describe('DSH-001 AC3: public fields only', () => {
  it('DSH-001 AC3: the tournament read keeps name, date, venue and the TV timeout-icon setting and drops any other field', async () => {
    fetchMock.mockResolvedValue(
      okJson({
        name: 'Rally — Slovenský pohár',
        date: '2026-12-29',
        venue: 'Bratislava',
        age: 12,
        sex: 'F',
        email: 'player@example.test',
      }),
    );
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useTournament(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    // The TV timeout-icon setting (ADM-002 item 1) is not personal; absent from the answer, it reads as on.
    expect(Object.keys(result.current.data ?? {}).sort()).toEqual(['anyCompleted', 'date', 'name', 'registrationOpen', 'support', 'tvTimeoutIcon', 'venue']);
    expect(result.current.data?.tvTimeoutIcon).toBe(true);
    // REG-001 item 6: absent means closed.
    expect(result.current.data?.registrationOpen).toBe(false);
    // DSH-017 item 1: absent means no completed division, so no Winners tab.
    expect(result.current.data?.anyCompleted).toBe(false);
  });

  it('DSH-001 AC3: the header shows the event place and date and no age or sex', async () => {
    renderShell('/tables');
    await screen.findByText('Bratislava');
    const header = screen.getByRole('banner').parentElement!;
    expect(header.textContent).not.toMatch(/\bage\b|\bsex\b|veku|pohlav/i);
  });
});

describe('DSH-016: the progress card never blocks the tabs', () => {
  it('DSH-016 AC1: with the progress read failing the card is left out and the tabs work', async () => {
    // This file's API stand-in has no progress read, so it fails as a broken server would.
    renderShell('/tables');
    await screen.findByText('Bratislava');
    expect(screen.getByRole('link', { name: 'Zápasy' }).getAttribute('href')).toBe('/t/t1/matches');
    expect(screen.getByRole('link', { name: 'Stoly' }).getAttribute('aria-current')).toBe('page');
    expect(screen.queryByRole('region', { name: 'PRIEBEH TURNAJA' })).toBeNull();
  });
});

describe('PLT-012 items 1 and 4: dark by default, light on the toggle, kept', () => {
  it('PLT-012 item 1: the site opens dark when nothing is stored', async () => {
    renderShell('/tables');
    await screen.findByText('Bratislava');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.classList.contains('light')).toBe(false);
  });

  it('PLT-012 item 4: the toggle switches to light and the choice is kept', async () => {
    renderShell('/tables');
    const toggle = await screen.findByRole('button', { name: 'Prepnúť na svetlý vzhľad' });
    act(() => toggle.click());
    expect(document.documentElement.classList.contains('light')).toBe(true);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(screen.getByRole('button', { name: 'Prepnúť na tmavý vzhľad' })).toBeTruthy();
  });

  it('PLT-012 item 4: a stored light choice is used on the next visit', async () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'light');
    applyStoredTheme();
    renderShell('/tables');
    await screen.findByText('Bratislava');
    expect(document.documentElement.classList.contains('light')).toBe(true);
  });
});

describe('DSH-012 items 6-8 and DSH-006 item 3: registering from the public site (#1226)', () => {
  const tournament = (registrationOpen: boolean) =>
    okJson({ name: 'Rally — Slovenský pohár', date: '2026-12-29', venue: 'Bratislava', registrationOpen });

  it('DSH-012 AC6: while registration is open, a "Registrácia" button to the form replaces the live badge', async () => {
    fetchMock.mockResolvedValue(tournament(true));
    renderShell('/tables');
    const button = await screen.findByRole('link', { name: 'Registrácia' });
    await waitFor(() => expect(document.querySelector('[data-header-register]')).not.toBeNull());
    expect(document.querySelector('[data-header-register]')?.getAttribute('href')).toBe('/t/t1/register');
    expect(button).toBeTruthy();
    expect(document.querySelector('.event-date')).toBeNull();
    expect(screen.queryByText('Registrácia uzavretá')).toBeNull();
  });

  it('DSH-012 AC7: while registration is closed, the live badge stays with a quiet "Registrácia uzavretá"', async () => {
    fetchMock.mockResolvedValue(tournament(false));
    renderShell('/tables');
    expect(await screen.findByText('Registrácia uzavretá')).toBeTruthy();
    expect(document.querySelector('.event-date')?.textContent).toContain('NAŽIVO');
    expect(document.querySelector('[data-header-register]')).toBeNull();
  });

  it.each([
    ['a stored personal link', () => localStorage.setItem('rally_player_link:t1', '/t/t1/player?token=tok-synthetic-1')],
    ['a referee PIN session', () => localStorage.setItem('rally_pin_session:t1', 'referee')],
    ['a buffet PIN session', () => localStorage.setItem('rally_pin_session:t1', 'buffet')],
    ['an admin session', () => adminSessionMock.mockResolvedValue(true)],
  ])('DSH-012 AC8: with %s the header shows the live badge only, nothing about registration', async (_label, arrange) => {
    arrange();
    fetchMock.mockResolvedValue(tournament(true));
    renderShell('/matches');
    await waitFor(() => expect(document.querySelector('.event-date')?.textContent).toContain('NAŽIVO'));
    // Give the session checks time to answer: the button must not appear afterwards either.
    await new Promise((r) => setTimeout(r, 50));
    expect(document.querySelector('[data-header-register]')).toBeNull();
    expect(screen.queryByText('Registrácia uzavretá')).toBeNull();
  });

  it.each([
    ['another tournament\'s personal link', () => localStorage.setItem('rally_player_link', '/t/t2/player?token=tok-synthetic-2')],
    ['another tournament\'s PIN session', () => localStorage.setItem('rally_pin_session:t2', 'referee')],
  ])('DSH-012 AC8: %s does not count as signed in here: the button shows', async (_label, arrange) => {
    arrange();
    fetchMock.mockResolvedValue(tournament(true));
    renderShell('/tables');
    await waitFor(() => expect(document.querySelector('[data-header-register]')).not.toBeNull());
  });

  it('DSH-012 AC9: the header reads the registration state again within a minute, so a close shows without a reload', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fetchMock.mockResolvedValue(tournament(true));
      renderShell('/tables');
      await waitFor(() => expect(document.querySelector('[data-header-register]')).not.toBeNull());
      fetchMock.mockResolvedValue(tournament(false));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(61_000);
      });
      await waitFor(() => expect(screen.getByText('Registrácia uzavretá')).toBeTruthy());
      expect(document.querySelector('[data-header-register]')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('DSH-006 AC3: without a personal link, the Hráč tab links to the form while registration is open', async () => {
    fetchMock.mockResolvedValue(tournament(true));
    renderShell('/player-view');
    const link = await screen.findByRole('link', { name: 'Registrovať sa' });
    expect(link.getAttribute('href')).toBe('/t/t1/register');
  });

  it('DSH-006 AC3 (Default): while registration is closed, the Hráč tab shows only the quiet closed text', async () => {
    fetchMock.mockResolvedValue(tournament(false));
    renderShell('/player-view');
    await waitFor(() => expect(document.querySelector('.player-tab-registration-closed')?.textContent).toBe('Registrácia uzavretá'));
    expect(screen.queryByRole('link', { name: 'Registrovať sa' })).toBeNull();
  });
});
