// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { StartPage } from '../StartPage';
import { TournamentListPage } from '../TournamentListPage';
import '@/lib/i18n';

const listMock = vi.fn();
const tournamentMock = vi.fn();

vi.mock('@/lib/api', () => ({
  api: {
    api: {
      public: {
        tournaments: { $get: (...args: unknown[]) => listMock(...args) },
        tournament: { $get: (...args: unknown[]) => tournamentMock(...args) },
      },
    },
  },
}));

// The header's organiser session check (DSH-014 item 3) answers "signed out".
vi.mock('../../admin/auth-api', () => ({ hasSession: async () => false, signOut: async () => true }));

const okJson = (body: unknown) => ({ ok: true, json: async () => body }) as unknown as Response;

function renderAt(path: string) {
  const root = createRootRoute({ component: () => <Outlet /> });
  const routes = [
    createRoute({ getParentRoute: () => root, path: '/', component: StartPage }),
    createRoute({ getParentRoute: () => root, path: '/turnaje', component: TournamentListPage }),
    createRoute({ getParentRoute: () => root, path: '/admin/sign-in', component: () => <p>sign-in</p> }),
  ];
  const router = createRouter({ routeTree: root.addChildren(routes), history: createMemoryHistory({ initialEntries: [path] }) });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

beforeEach(() => {
  listMock.mockReset();
  tournamentMock.mockReset();
});
afterEach(() => cleanup());

describe('DSH-008 the start page', () => {
  it('DSH-008 AC1: / is a static Slovak page that explains the app and reads no tournament data', async () => {
    renderAt('/');
    expect(await screen.findByRole('heading', { level: 1, name: 'Turnaje v stolnom tenise na jednom mieste' })).toBeTruthy();
    expect(screen.getByText(/Choppa vedie jednodňový turnaj/)).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Čo Choppa robí' })).toBeTruthy();
    expect(listMock).not.toHaveBeenCalled();
    expect(tournamentMock).not.toHaveBeenCalled();
  });

  it('DSH-008 AC2: it links to /turnaje and has a "Pre organizátorov" button to /admin/sign-in', async () => {
    renderAt('/');
    expect((await screen.findByRole('link', { name: 'Zoznam turnajov' })).getAttribute('href')).toBe('/turnaje');
    // The page's own button, beside the header's link (DSH-014).
    const showcase = within(screen.getByRole('region', { name: 'Čo Choppa robí' }));
    expect(showcase.getByRole('link', { name: 'Pre organizátorov' }).getAttribute('href')).toBe('/admin/sign-in');
  });

  it('DSH-008 AC3: / stays on the start page and does not redirect to the Tables tab', async () => {
    const router = renderAt('/');
    await screen.findByRole('heading', { level: 1 });
    expect(router.state.location.pathname).toBe('/');
  });
});

describe('DSH-009 /turnaje', () => {
  it('DSH-009 AC1: /turnaje lists the tournaments the public endpoint returns, without a login', async () => {
    listMock.mockResolvedValue(okJson({ tournaments: [
      { id: 'abcde12345', name: 'Vianočný turnaj', venue: 'Žilina', date: '2026-12-29' },
      { id: 'fghij67890', name: 'Jesenný pohár', venue: 'Košice', date: '2026-10-10' },
    ] }));
    renderAt('/turnaje');
    const list = await screen.findByRole('list');
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(listMock).toHaveBeenCalledTimes(1);
  });

  it('DSH-009 AC2: each row shows only the name, venue and date, and opens /t/<id>/tables', async () => {
    listMock.mockResolvedValue(okJson({ tournaments: [{ id: 'abcde12345', name: 'Vianočný turnaj', venue: 'Žilina', date: '2026-12-29' }] }));
    renderAt('/turnaje');
    const row = await screen.findByRole('link', { name: 'Otvoriť turnaj Vianočný turnaj' });
    expect(row.getAttribute('href')).toBe('/t/abcde12345/tables');
    expect(row.textContent).toBe('Vianočný turnajŽilina29. 12. 2026');
  });

  it('DSH-009 AC4: rows keep the server order (newest date first, then Slovak name order)', async () => {
    listMock.mockResolvedValue(okJson({ tournaments: [
      { id: 'a000000001', name: 'Neskorší', venue: 'Nitra', date: '2026-06-01' },
      { id: 'a000000002', name: 'Cífer', venue: 'Nitra', date: '2026-05-01' },
      { id: 'a000000003', name: 'Čadca', venue: 'Nitra', date: '2026-05-01' },
    ] }));
    renderAt('/turnaje');
    await screen.findByRole('list');
    expect(screen.getAllByRole('link', { name: /^Otvoriť turnaj/ }).map((a) => a.getAttribute('aria-label'))).toEqual([
      'Otvoriť turnaj Neskorší', 'Otvoriť turnaj Cífer', 'Otvoriť turnaj Čadca',
    ]);
  });

  it('DSH-009 AC4: with no tournament the page says there are none', async () => {
    listMock.mockResolvedValue(okJson({ tournaments: [] }));
    renderAt('/turnaje');
    expect(await screen.findByText('Zatiaľ tu nie sú žiadne turnaje.')).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('DSH-009: a failed load shows an error with a retry, never a raw code', async () => {
    listMock.mockResolvedValueOnce({ ok: false, json: async () => ({ code: 'INTERNAL_ERROR' }) } as unknown as Response);
    renderAt('/turnaje');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Zoznam turnajov sa nepodarilo načítať.');
    expect(alert.textContent).not.toContain('INTERNAL_ERROR');
    listMock.mockResolvedValueOnce(okJson({ tournaments: [{ id: 'abcde12345', name: 'Vianočný turnaj', venue: 'Žilina', date: '2026-12-29' }] }));
    within(alert).getByRole('button', { name: 'Skúsiť znova' }).click();
    expect(await screen.findByRole('link', { name: 'Otvoriť turnaj Vianočný turnaj' })).toBeTruthy();
  });
});
