// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import i18n from '@/lib/i18n';
import { AdminConsole } from '../console/AdminConsole';
import { SectionPlaceholder } from '../console/SectionPlaceholder';
import { PLATFORM_SECTIONS, TOURNAMENT_SECTIONS } from '../console/sections';
import skAdmin from '@/locales/sk/admin.json';

const mockNavigate = vi.fn();
const TID = '7c1f0b8e-2d4a-4e33-9a51-0f6b2c8d9e10';
let mockPath = `/admin/t/${TID}/audit`;
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
  useLocation: () => ({ pathname: mockPath }),
  Outlet: () => <SectionPlaceholder id="audit" />,
  Link: ({ children, to, params, className, ...rest }: { children: React.ReactNode; to: string; params?: Record<string, string>; className?: string; 'aria-current'?: 'page' }) => (
    <a href={to.replace('$tournamentId', params?.tournamentId ?? '$tournamentId')} className={className} {...rest}>
      {children}
    </a>
  ),
}));

const reply = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });

function fakeServer(opts: { user?: unknown; tournament?: unknown; signOut?: () => Response; refused?: number }) {
  const m = vi.fn(async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
    if (url === '/api/auth/get-session') return reply(200, opts.user === undefined ? null : { session: { id: 's' }, user: opts.user });
    if (url.endsWith(`/api/admin/t/${TID}/tournament`)) return opts.tournament === undefined ? (opts.refused === 403 ? reply(403, { code: 'FORBIDDEN' }) : reply(404, { code: 'NOT_FOUND' })) : reply(200, { date: '2026-12-29', status: 'Draft', ...(opts.tournament as object) });
    if (url === '/api/auth/sign-out') return opts.signOut!();
    throw new Error(`unexpected ${url}`);
  });
  vi.stubGlobal('fetch', m);
  return m;
}

/** The router's path and the address bar together: the RPC client scopes admin requests by the address (console-scope.ts). */
function setPath(path: string) {
  mockPath = path;
  window.history.replaceState(null, '', path);
}

/** The header's own sign-out button (the "Menu" holds a second one for narrow screens; jsdom applies no CSS). */
const signOutButton = () => document.querySelector<HTMLButtonElement>('.admin-header-actions > .admin-signout')!;

function renderConsole() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <AdminConsole />
    </QueryClientProvider>,
  );
}

describe('ADM-001 AC2: admin console frame', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setPath(`/admin/t/${TID}/audit`);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('ADM-001 AC2, ADM-011 AC8: every section of the chosen tournament links to its own route under /admin/t/<id>/, in the sidebar and in the phone navigation', () => {
    fakeServer({});
    renderConsole();
    const navs = screen.getAllByRole('navigation', { name: 'Časti správy turnaja' });
    expect(navs).toHaveLength(2);
    for (const nav of navs) {
      const hrefs = within(nav).getAllByRole('link').map((a) => a.getAttribute('href'));
      expect(hrefs).toEqual(TOURNAMENT_SECTIONS.map((s) => `/admin/t/${TID}/${s.id}`));
    }
  });

  it('ADM-011 AC1: with no tournament chosen, the navigation offers the tournament list (and approvals to a platform admin only)', async () => {
    setPath('/admin');
    fakeServer({ user: { email: 'organizator@example.test', role: 'organiser', approvalStatus: 'approved' } });
    renderConsole();
    const nav = screen.getAllByRole('navigation', { name: 'Časti správy turnaja' })[0];
    expect(within(nav).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/admin']);
    expect(screen.getByRole('heading', { level: 1, name: skAdmin.console.sections.tournaments.title })).toBeInTheDocument();
    expect(screen.queryByText('Všetky turnaje')).toBeNull();
  });

  it('ADM-011 AC3: a chosen tournament is named in the frame, with its state and a link back to the list', async () => {
    fakeServer({ tournament: { name: 'Vianočný turnaj Senec', venue: 'Senec' } });
    renderConsole();
    expect(await screen.findAllByText('Vianočný turnaj Senec')).toHaveLength(2);
    expect(screen.getByText('Stav turnaja: Koncept')).toBeInTheDocument();
    const back = screen.getAllByRole('link', { name: /Všetky turnaje/ });
    expect(back.length).toBeGreaterThan(0);
    for (const link of back) expect(link).toHaveAttribute('href', '/admin');
  });

  it('ADM-011 AC4: an unknown or another owner\'s tournament shows "not found" with a link back, and no section', async () => {
    fakeServer({});
    renderConsole();
    expect(await screen.findByRole('heading', { level: 1, name: 'Turnaj sa nenašiel' })).toBeInTheDocument();
    expect(screen.queryByText('Zatiaľ tu nič nie je')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Záznam zmien' })).toBeNull();
  });

  it('ADM-011 AC4: another owner\'s tournament answers 403 (owner\'s answer, 2026-12-18) and shows the same "not found" screen', async () => {
    fakeServer({ refused: 403 });
    renderConsole();
    expect(await screen.findByRole('heading', { level: 1, name: 'Turnaj sa nenašiel' })).toBeInTheDocument();
    expect(screen.getByText(/k nemu váš účet nemá prístup/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Záznam zmien' })).toBeNull();
  });

  /** The header's two forms of the links (CSS shows one of them): the row and the folded "Menu". */
  const linkNavs = () => screen.getAllByRole('navigation', { name: 'Odkazy na turnaj a návod' });

  it('ADM-020 AC1 to AC5: the header holds the links in order, "Rozhodca" without an icon, in a row and in one "Menu" with the sign-out', () => {
    fakeServer({ tournament: { name: 'Vianočný turnaj Senec', venue: 'Senec' } });
    renderConsole();
    const navs = linkNavs();
    expect(navs).toHaveLength(2);
    for (const nav of navs) {
      expect(nav.closest('header')).not.toBeNull();
      expect(within(nav).getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('target')])).toEqual([
        ['Verejná stránka', `/t/${TID}/tables`, null],
        ['TV režim (otvorí sa v novej karte)', `/t/${TID}/tv`, '_blank'],
        ['Bufet', `/t/${TID}/buffet`, null],
        ['Rozhodca', `/t/${TID}/referee`, null],
        ['Návod', '/navod', null],
      ]);
      expect(within(nav).getByRole('link', { name: 'Rozhodca' }).querySelector('svg')).toBeNull();
    }
    // The sign-out is the last entry of the "Menu" and, on a wide screen, the header's own button.
    const menu = navs[1];
    expect(within(menu).getByRole('button', { name: 'Odhlásiť sa' })).toBe(menu.lastElementChild);
    expect(within(navs[0]).queryByRole('button')).toBeNull();
    expect(document.querySelector('.admin-header-actions > .admin-signout')).toHaveTextContent('Odhlásiť sa');
    expect(screen.getByText('Menu').closest('summary')).not.toBeNull();
    // AC3: both links back to the list stay, and there is no link to the public tournament list.
    expect(screen.getAllByRole('link', { name: 'Všetky turnaje' })).toHaveLength(2);
    expect(document.querySelector('a[href="/turnaje"]')).toBeNull();
    expect(screen.queryByText('Konzola rozhodcu')).toBeNull();
  });

  it('ADM-020 AC1, AC2: with no tournament chosen only the manual is linked', () => {
    setPath('/admin');
    fakeServer({});
    renderConsole();
    for (const nav of linkNavs()) expect(within(nav).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(['/navod']);
  });

  it('ADM-020 AC3: an unknown tournament shows no referee link, as none of its other links', async () => {
    fakeServer({});
    renderConsole();
    await screen.findByRole('heading', { level: 1, name: 'Turnaj sa nenašiel' });
    for (const nav of linkNavs()) expect(within(nav).getAllByRole('link').map((a) => a.textContent)).toEqual(['Návod']);
  });

  it('ADM-020 AC4: the "Menu" closes when an entry is picked and on Escape, and its sign-out signs out', async () => {
    const m = fakeServer({ signOut: () => reply(200, { success: true }) });
    renderConsole();
    const menu = screen.getByText('Menu').closest('details')!;
    menu.open = true;
    fireEvent.click(within(menu).getByRole('link', { name: 'Návod' }));
    expect(menu.open).toBe(false);
    menu.open = true;
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(menu.open).toBe(false);
    menu.open = true;
    fireEvent.click(within(menu).getByRole('button', { name: 'Odhlásiť sa' }));
    expect(menu.open).toBe(false);
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/admin/sign-in', replace: true }));
    expect(m.mock.calls.some((c) => c[0] === '/api/auth/sign-out')).toBe(true);
  });

  it('ADM-010 AC3: the approvals section is listed for a platform admin only', async () => {
    setPath('/admin');
    fakeServer({ user: { email: 'sprava@example.test', role: 'platform_admin', approvalStatus: 'approved' } });
    renderConsole();
    await waitFor(() => expect(screen.getAllByRole('link', { name: /Účty/ })).toHaveLength(2));
    cleanup();
    fakeServer({ user: { email: 'organizator@example.test', role: 'organiser', approvalStatus: 'approved' } });
    renderConsole();
    await waitFor(() => expect(screen.getByText('organizator@example.test')).toBeInTheDocument());
    expect(screen.queryByRole('link', { name: /Účty/ })).toBeNull();
  });

  it('ADM-001 AC2: the current section is marked and its heading comes from the locale files', () => {
    fakeServer({});
    renderConsole();
    const current = screen.getAllByRole('link', { current: 'page' });
    expect(current).toHaveLength(2);
    expect(current[0]).toHaveAttribute('href', `/admin/t/${TID}/audit`);
    expect(screen.getByRole('heading', { level: 1, name: 'Záznam zmien' })).toBeInTheDocument();
    expect(screen.getByText('HISTÓRIA AKTIVÍT')).toBeInTheDocument();
  });

  it('ADM-001 AC2: a section without a screen shows the empty state with a true text and no data', () => {
    fakeServer({});
    renderConsole();
    expect(screen.getByText('Zatiaľ tu nič nie je')).toBeInTheDocument();
    expect(screen.getByText('Táto časť správy sa ešte pripravuje.')).toBeInTheDocument();
  });

  it('ADM-001 AC2: every section has all four texts, and no prototype-only notice is built', () => {
    for (const s of [...TOURNAMENT_SECTIONS, ...PLATFORM_SECTIONS]) {
      for (const field of ['label', 'eyebrow', 'title', 'description']) {
        const translate = i18n.t as unknown as (key: string, options: object) => string;
        expect(translate(`console.sections.${s.id}.${field}`, { ns: 'admin' }), `${s.id}.${field}`).not.toContain('console.sections');
      }
    }
    expect(JSON.stringify(skAdmin)).not.toMatch(/PROTOTYP|NESYNCHRONIZ|IBA MIESTNY|MIESTNA UKÁŽKA|Zmeny zostávajú v tomto zariadení/);
  });

  it('ADM-001 AC2: the signed-in name shows only when the session answer gives one', async () => {
    fakeServer({ user: { id: 'u', name: 'Správca Test', email: 'sprava@example.test' } });
    renderConsole();
    expect(await screen.findByText('Správca Test')).toBeInTheDocument();
    cleanup();
    fakeServer({ user: { id: 'u' } });
    renderConsole();
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/auth/get-session', expect.anything()));
    await new Promise((r) => setTimeout(r, 30));
    expect(document.querySelector('.admin-user')).toBeNull();
  });

  it('ADM-001 AC2: sign-out posts {} to /api/auth/sign-out and goes to the sign-in screen', async () => {
    const m = fakeServer({ signOut: () => reply(200, { success: true }) });
    renderConsole();
    fireEvent.click(signOutButton());
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/admin/sign-in', replace: true }));
    const call = m.mock.calls.find((c) => c[0] === '/api/auth/sign-out') as unknown as [string, RequestInit];
    expect(call[1].method).toBe('POST');
    expect(call[1].body).toBe('{}');
  });

  it('ADM-001 AC2: a failed sign-out stays on the screen and says so', async () => {
    fakeServer({ signOut: () => reply(500, { code: 'INTERNAL_SERVER_ERROR' }) });
    renderConsole();
    fireEvent.click(signOutButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('Odhlásenie sa nepodarilo.');
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('ADM-011 AC3: the frame reads the chosen tournament from its own admin route, never the public "current" one', async () => {
    const m = fakeServer({ tournament: { name: 'Vianočný turnaj Senec', venue: 'Senec' } });
    renderConsole();
    await screen.findAllByText('Vianočný turnaj Senec');
    const urls = m.mock.calls.map(([u]) => (typeof u === 'string' ? u : u instanceof URL ? u.pathname : (u as Request).url));
    expect(urls.some((u) => u.endsWith(`/api/admin/t/${TID}/tournament`))).toBe(true);
    expect(urls.some((u) => u.endsWith('/api/public/tournament'))).toBe(false);
  });

  it('ADM-001 AC2: the focus moves to the new heading after a change of section, not on the first load', async () => {
    fakeServer({});
    const view = renderConsole();
    expect(screen.getByRole('heading', { level: 1 })).not.toHaveFocus();
    setPath(`/admin/t/${TID}/export`);
    view.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <AdminConsole />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Export údajov' })).toHaveFocus());
  });

  it('ADM-001 AC2: the export description is the prototype\'s text', () => {
    expect(skAdmin.console.sections.export.description).toBe('Stiahni CSV súbory z aktuálnych údajov turnaja.');
  });

  it('ADM-001 AC2: the sidebar scrolls when it is taller than the window; on the light theme small orange text takes the text colour', () => {
    const css = readFileSync(resolve(__dirname, '../console/console.css'), 'utf8');
    expect(css).toMatch(/\.admin-sidebar \{[^}]*overflow-y: auto/);
    expect(css).toMatch(/\.light \.admin-navigation a\.admin-nav-active[^{]*\{ color: var\(--foreground\)/);
  });
});
