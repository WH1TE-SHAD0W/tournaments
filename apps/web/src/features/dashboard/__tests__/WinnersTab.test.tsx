// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { liveKeys } from '@/lib/live';
import { LiveProvider } from '@/lib/live/provider';
import { PublicShell } from '../PublicShell';
import { WinnersTab } from '../WinnersTab';
import { fakeLiveClient, okJson } from './tab-helpers';
import '@/lib/i18n';

const tournamentGet = vi.fn();
const standingsGet = vi.fn();

vi.mock('@/lib/api', () => ({
  api: {
    api: {
      public: {
        tournament: { $get: (...args: unknown[]) => tournamentGet(...args) },
        standings: { $get: (...args: unknown[]) => standingsGet(...args) },
        tables: { $get: async () => okJson({ tables: [] }) },
      },
    },
  },
}));
vi.mock('../../admin/auth-api', () => ({ hasSession: async () => false }));

const info = (over: Record<string, unknown> = {}) =>
  okJson({ name: 'Choppa', date: '2026-12-29', venue: 'Bratislava', registrationOpen: false, anyCompleted: true, support: null, ...over });

// Synthetic Slovak names (docs/05-slovak.md).
const placing = (place: number, name: string) => ({ place, playerId: name, name });
const division = (id: string, name: string, order: number, placings: ReturnType<typeof placing>[]) => ({ id, name, order, placings, stage: placings.length ? 'completed' : 'group_stage', groups: [] });
const MEN = division('d-m', 'Muži 18–35', 1, [placing(1, 'Peter Novák'), placing(2, 'Ján Vlček'), placing(3, 'Martin Tomčík')]);
const WOMEN_OPEN = division('d-z', 'Ženy', 0, []);
const standings = (...divisions: unknown[]) => okJson({ divisions });

function open(path = '/winners') {
  const root = createRootRoute({ component: () => <Outlet /> });
  const site = createRoute({ getParentRoute: () => root, path: '/t/$tournamentId', component: () => <Outlet /> });
  const layout = createRoute({ getParentRoute: () => site, id: '_public', component: PublicShell });
  const tabs = [
    createRoute({ getParentRoute: () => layout, path: '/winners', component: WinnersTab }),
    createRoute({ getParentRoute: () => layout, path: '/tables', component: () => <p>tab Stoly</p> }),
  ];
  const router = createRouter({
    routeTree: root.addChildren([site.addChildren([layout.addChildren(tabs)])]),
    history: createMemoryHistory({ initialEntries: [`/t/t1${path}`] }),
  });
  window.history.replaceState(null, '', `/t/t1${path}`);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <LiveProvider client={fakeLiveClient().client}>
        <RouterProvider router={router as never} />
      </LiveProvider>
    </QueryClientProvider>,
  );
  return { ...view, router, queryClient };
}

const tabTexts = async () => within(await screen.findByRole('navigation', { name: 'Pohľady prehľadu' })).getAllByRole('link').map((a) => a.textContent);
const podium = async (name: string) => (await screen.findByRole('heading', { name })).closest('section') as HTMLElement;
const steps = (el: HTMLElement) => within(el).getAllByRole('listitem').map((li) => [li.getAttribute('data-place'), li.textContent]);

beforeEach(() => {
  tournamentGet.mockReset().mockImplementation(async () => info());
  standingsGet.mockReset().mockImplementation(async () => standings(MEN, WOMEN_OPEN));
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

describe('DSH-017 and DSH-001 AC1: the Winners tab', () => {
  it('DSH-017 AC1, DSH-001 AC1: with a completed division the tab stands right after Play-off, before Hráč and Podpora', async () => {
    tournamentGet.mockImplementation(async () => info({ support: { iban: 'SK3112000000198742637541', recipient: 'Klub', text: '' } }));
    open();
    await waitFor(async () => expect(await tabTexts()).toEqual(['Stoly', 'Zápasy', 'Skupiny', 'Play-off', 'Víťazi', 'Hráč', 'Podpora']));
    expect(screen.getByRole('link', { name: 'Víťazi' }).getAttribute('aria-current')).toBe('page');
  });

  it('DSH-017 AC1: with no completed division there is no tab and the address leads to the Tables tab', async () => {
    tournamentGet.mockImplementation(async () => info({ anyCompleted: false }));
    const { router } = open();
    expect(await screen.findByText('tab Stoly')).toBeTruthy();
    expect(router.state.location.pathname).toBe('/t/t1/tables');
    expect(await tabTexts()).not.toContain('Víťazi');
    expect(screen.queryByRole('heading', { name: 'Muži 18–35' })).toBeNull();
  });

  it('DSH-017 AC2: one podium per completed division only, a screen reader hears 1, 2, 3', async () => {
    open();
    const men = await podium('Muži 18–35');
    expect(steps(men)).toEqual([
      ['1', '1. miestoPeter Novák1'],
      ['2', '2. miestoJán Vlček2'],
      ['3', '3. miestoMartin Tomčík3'],
    ]);
    expect(within(men).queryByRole('table')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Ženy' })).toBeNull();
  });

  it('DSH-017 AC2: podiums come in the order of the divisions screen', async () => {
    standingsGet.mockImplementation(async () => standings(MEN, division('d-z', 'Ženy', 0, [placing(1, 'Mária Kováčová')])));
    const { container } = open();
    await podium('Ženy');
    expect([...container.querySelectorAll('.winners-title')].map((h) => h.textContent)).toEqual(['Ženy', 'Muži 18–35']);
  });

  it('DSH-017 AC3: players sharing a place stand together on its step, and a place nobody took has no step', async () => {
    standingsGet.mockImplementation(async () => standings(division('d-m', 'Muži 18–35', 0, [placing(1, 'Ján Vlček'), placing(1, 'Peter Novák'), placing(3, 'Martin Tomčík')])));
    open();
    const men = await podium('Muži 18–35');
    expect(steps(men)).toEqual([
      ['1', '1. miestoJán VlčekPeter Novák1'],
      ['3', '3. miestoMartin Tomčík3'],
    ]);
  });

  it('DSH-017 AC3: a final without a third-place match shows two steps', async () => {
    standingsGet.mockImplementation(async () => standings(division('d-m', 'Muži 18–35', 0, [placing(1, 'Peter Novák'), placing(2, 'Ján Vlček')])));
    open();
    expect(steps(await podium('Muži 18–35')).map(([place]) => place)).toEqual(['1', '2']);
  });

  it('DSH-017 AC4: a division completed while the page is open gets its podium without a reload', async () => {
    const { queryClient } = open();
    await podium('Muži 18–35');
    standingsGet.mockImplementation(async () => standings(MEN, division('d-z', 'Ženy', 0, [placing(1, 'Mária Kováčová')])));
    // what a `stage` refresh does (lib/live/keys.ts)
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: liveKeys.standings() });
    });
    expect(await podium('Ženy')).toBeTruthy();
    expect(await podium('Muži 18–35')).toBeTruthy();
  });

  it('DSH-017 AC4: the first completed division brings the tab to an open page within a minute', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      tournamentGet.mockImplementation(async () => info({ anyCompleted: false }));
      open('/tables');
      await screen.findByText('tab Stoly');
      expect(await tabTexts()).not.toContain('Víťazi');
      tournamentGet.mockImplementation(async () => info());
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      await waitFor(async () => expect(await tabTexts()).toContain('Víťazi'));
    } finally {
      vi.useRealTimers();
    }
  });

  it('DSH-017 AC3: a completed division where nobody took a place says there are no winners, not that it is loading', async () => {
    standingsGet.mockImplementation(async () => standings(WOMEN_OPEN));
    open();
    expect(await screen.findByText('Zatiaľ tu nie sú žiadni víťazi.')).toBeTruthy();
    expect(screen.queryByText('Načítavame víťazov…')).toBeNull();
  });

  it('DSH-017 AC4: a failed read is an error with a retry, and the retry shows the podium', async () => {
    standingsGet.mockRejectedValueOnce(new Error('down'));
    open();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Víťazov sa nepodarilo načítať.');
    await act(async () => within(alert).getByRole('button', { name: 'Skúsiť znova' }).click());
    expect(await podium('Muži 18–35')).toBeTruthy();
  });
});
