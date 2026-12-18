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
import { ADMIN_SECTIONS } from '../console/sections';
import skAdmin from '@/locales/sk/admin.json';

const mockNavigate = vi.fn();
let mockPath = '/admin/audit';
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
  useLocation: () => ({ pathname: mockPath }),
  Outlet: () => <SectionPlaceholder id="audit" />,
  Link: ({ children, to, className, ...rest }: { children: React.ReactNode; to: string; className?: string; 'aria-current'?: 'page' }) => (
    <a href={to} className={className} {...rest}>
      {children}
    </a>
  ),
}));

const reply = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });

function fakeServer(opts: { user?: unknown; tournament?: unknown; signOut?: () => Response }) {
  const m = vi.fn(async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url;
    if (url === '/api/auth/get-session') return reply(200, opts.user === undefined ? null : { session: { id: 's' }, user: opts.user });
    if (url.endsWith('/api/public/tournament')) return opts.tournament === undefined ? reply(404, { code: 'NOT_FOUND' }) : reply(200, { date: '2026-12-29', divisions: [], ...(opts.tournament as object) });
    if (url === '/api/auth/sign-out') return opts.signOut!();
    throw new Error(`unexpected ${url}`);
  });
  vi.stubGlobal('fetch', m);
  return m;
}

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
    mockPath = '/admin/audit';
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('ADM-001 AC2: every section is a link to its own /admin route, in the sidebar and in the phone navigation', () => {
    fakeServer({});
    renderConsole();
    const navs = screen.getAllByRole('navigation', { name: 'Časti správy turnaja' });
    expect(navs).toHaveLength(2);
    for (const nav of navs) {
      const hrefs = within(nav).getAllByRole('link').map((a) => a.getAttribute('href'));
      expect(hrefs).toEqual(ADMIN_SECTIONS.filter((s) => !s.platformAdminOnly).map((s) => s.path));
      expect(hrefs.every((h) => h!.startsWith('/admin/'))).toBe(true);
    }
  });

  it('ADM-010 AC3: the approvals section is listed for a platform admin only', async () => {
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
    expect(current[0]).toHaveAttribute('href', '/admin/audit');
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
    for (const s of ADMIN_SECTIONS) {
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

  it('ADM-001 AC2: the tournament block shows only when the server gives a name', async () => {
    fakeServer({ tournament: { name: 'Rally Open', venue: 'Bratislava' } });
    renderConsole();
    expect(await screen.findByText('Rally Open')).toBeInTheDocument();
    expect(screen.getByText('Bratislava')).toBeInTheDocument();
    cleanup();
    fakeServer({});
    renderConsole();
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByText('AKTUÁLNY TURNAJ')).toBeNull();
  });

  it('ADM-001 AC2: sign-out posts {} to /api/auth/sign-out and goes to the sign-in screen', async () => {
    const m = fakeServer({ signOut: () => reply(200, { success: true }) });
    renderConsole();
    fireEvent.click(screen.getByRole('button', { name: 'Odhlásiť sa' }));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/admin/sign-in', replace: true }));
    const call = m.mock.calls.find((c) => c[0] === '/api/auth/sign-out') as unknown as [string, RequestInit];
    expect(call[1].method).toBe('POST');
    expect(call[1].body).toBe('{}');
  });

  it('ADM-001 AC2: a failed sign-out stays on the screen and says so', async () => {
    fakeServer({ signOut: () => reply(500, { code: 'INTERNAL_SERVER_ERROR' }) });
    renderConsole();
    fireEvent.click(screen.getByRole('button', { name: 'Odhlásiť sa' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Odhlásenie sa nepodarilo.');
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('ADM-001 AC2: the tournament header is read from the server\'s public route, never from a route that does not exist', async () => {
    const m = fakeServer({ tournament: { name: 'Rally Open', venue: 'Bratislava' } });
    renderConsole();
    await screen.findByText('Rally Open');
    const urls = m.mock.calls.map(([u]) => (typeof u === 'string' ? u : u instanceof URL ? u.pathname : (u as Request).url));
    expect(urls.some((u) => u.endsWith('/api/public/tournament'))).toBe(true);
    expect(urls.some((u) => u.endsWith('/api/tournament'))).toBe(false);
  });

  it('ADM-001 AC2: the focus moves to the new heading after a change of section, not on the first load', async () => {
    fakeServer({});
    const view = renderConsole();
    expect(screen.getByRole('heading', { level: 1 })).not.toHaveFocus();
    mockPath = '/admin/export';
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
