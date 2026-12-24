// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Outlet, RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { decode } from 'bysquare/pay';
import { PublicShell } from '../../dashboard/PublicShell';
import { publicKeys } from '../../dashboard/useTournament';
import { SupportTab } from '../SupportTab';
import { decodeQrSvg } from './decode-qr';
import '@/lib/i18n';

const tournamentMock = vi.fn();

vi.mock('@/lib/api', () => ({
  api: { api: { public: { tournament: { $get: () => tournamentMock() } } } },
}));
vi.mock('../../admin/auth-api', () => ({ hasSession: () => Promise.resolve(false) }));
vi.mock('../../sponsors/SponsorsCard', () => ({ SponsorsCard: () => <aside data-testid="sponsors-card" /> }));

// A published example IBAN and an invented recipient, never a real account.
const SUPPORT = { iban: 'SK3112000000198742637541', recipient: 'Klub Príklad', text: 'Ďakujeme za podporu.' };
const info = (support: typeof SUPPORT | null) => ({
  ok: true,
  json: async () => ({ name: 'Turnaj o pohár', date: '2026-12-29', venue: 'Prešov', tvTimeoutIcon: true, registrationOpen: false, support }),
});

function open(path: string, tournament = 't1', queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  window.history.replaceState(null, '', `/t/${tournament}${path}`);
  const root = createRootRoute({ component: () => <Outlet /> });
  const site = createRoute({ getParentRoute: () => root, path: '/t/$tournamentId', component: () => <Outlet /> });
  const layout = createRoute({ getParentRoute: () => site, id: '_public', component: PublicShell });
  const tabs = [
    createRoute({ getParentRoute: () => layout, path: '/tables', component: () => <p>Stránka stolov</p> }),
    createRoute({ getParentRoute: () => layout, path: '/support', component: SupportTab }),
  ];
  const router = createRouter({
    routeTree: root.addChildren([site.addChildren([layout.addChildren(tabs)])]),
    history: createMemoryHistory({ initialEntries: [`/t/${tournament}${path}`] }),
  });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
  return { router, queryClient };
}

const tabNames = async () =>
  within(await screen.findByRole('navigation', { name: 'Pohľady prehľadu' }))
    .getAllByRole('link')
    .map((link) => link.textContent);

beforeEach(() => tournamentMock.mockResolvedValue(info(SUPPORT)));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('The "Podpora" tab (SPN-012, DSH-001 item 8)', () => {
  it('SPN-012 AC1, DSH-001 AC8: while support is on, "Podpora" is one more tab, the last', async () => {
    open('/tables');
    await waitFor(async () => expect(await tabNames()).toEqual(['Stoly', 'Zápasy', 'Skupiny', 'Play-off', 'Hráč', 'Podpora']));
    expect(screen.getByRole('link', { name: 'Podpora' })).toHaveAttribute('href', '/t/t1/support');
    expect(screen.getByTestId('sponsors-card')).toBeInTheDocument();
  });

  it('SPN-012 AC1: while support is off there is no such tab and the address leads to the Tables tab', async () => {
    tournamentMock.mockResolvedValue(info(null));
    const { router } = open('/support');
    expect(await screen.findByText('Stránka stolov')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/t/t1/tables');
    expect(await tabNames()).not.toContain('Podpora');
  });

  it('SPN-012 AC1: switching support off removes the tab and leaves the open page', async () => {
    const { router, queryClient } = open('/support');
    await screen.findByRole('heading', { name: 'Podpor nás' });
    tournamentMock.mockResolvedValue(info(null));
    await act(() => queryClient.invalidateQueries({ queryKey: publicKeys.tournament }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/t/t1/tables'));
    expect(await tabNames()).not.toContain('Podpora');
  });

  it('DSH-001 AC5, SPN-012 AC1: another tournament\'s page never shows these bank details from the cache', async () => {
    const { queryClient } = open('/support');
    await screen.findByRole('heading', { name: 'Podpor nás' });
    // The same browser session moves on to another tournament within the minute the first answer stays fresh.
    cleanup();
    tournamentMock.mockResolvedValue(info(null));
    const { router } = open('/support', 't2', queryClient);
    await waitFor(() => expect(router.state.location.pathname).toBe('/t/t2/tables'));
    expect(screen.queryByText('Klub Príklad')).toBeNull();
    expect(await tabNames()).not.toContain('Podpora');
  });

  it('SPN-012 AC2: the heading, the text, the QR code, the caption, the name and the IBAN in groups of four; no sponsors card', async () => {
    open('/support');
    expect(await screen.findByRole('heading', { name: 'Podpor nás' })).toBeInTheDocument();
    expect(screen.getByText('Ďakujeme za podporu.')).toBeInTheDocument();
    expect(screen.getByText('Naskenuj v bankovej aplikácii')).toBeInTheDocument();
    expect(screen.getByText('Klub Príklad')).toBeInTheDocument();
    expect(screen.getByText('SK31 1200 0000 1987 4263 7541')).toBeInTheDocument();
    const qr = screen.getByRole('img', { name: 'QR kód na platbu prevodom' });
    expect(Number(qr.getAttribute('width'))).toBeGreaterThanOrEqual(240);
    const [payment] = decode(decodeQrSvg(qr)!).payments;
    expect(payment).toMatchObject({ paymentNote: 'Podpora: Turnaj o pohar', bankAccounts: [{ iban: SUPPORT.iban }] });
    expect(screen.queryByTestId('sponsors-card')).toBeNull();
  });

  it('SPN-012 AC3: "Kopírovať" copies the name, and the IBAN without spaces, and confirms it', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    open('/support');
    fireEvent.click(await screen.findByRole('button', { name: 'Kopírovať IBAN' }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(SUPPORT.iban));
    expect(screen.getByRole('button', { name: 'Kopírovať IBAN' })).toHaveTextContent('Skopírované');
    fireEvent.click(screen.getByRole('button', { name: 'Kopírovať meno príjemcu' }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith('Klub Príklad'));
  });

  it('SPN-012 AC3: when the browser refuses the clipboard, the page says so and the text stays to be selected', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
    open('/support');
    fireEvent.click(await screen.findByRole('button', { name: 'Kopírovať IBAN' }));
    expect(await screen.findByText('Kopírovanie sa nepodarilo. Označ text a skopíruj ho ručne.')).toBeInTheDocument();
    expect(screen.getByText('SK31 1200 0000 1987 4263 7541')).toBeInTheDocument();
  });

  it('SPN-012 AC4: the page says the payment goes straight to the organiser and the app does not process it', async () => {
    open('/support');
    expect(await screen.findByText('Platba ide priamo organizátorovi. Táto aplikácia ju nespracúva.')).toBeInTheDocument();
  });
});
