// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import '@/lib/i18n';
import { TournamentsScreen } from '../TournamentsScreen';
import { CreateTournamentScreen } from '../CreateTournamentScreen';
import { TournamentActionScreen } from '../TournamentActionScreen';
import { dropTournamentAnswers } from '../console-cache';
import { actionsFor } from '../tournaments-api';

const mockNavigate = vi.fn();
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mockNavigate,
  useLocation: () => ({ pathname: window.location.pathname, href: window.location.pathname }),
  Link: ({ children, to, params, ...rest }: { children: React.ReactNode; to: string; params?: Record<string, string> }) => (
    <a href={to.replace('$tournamentId', params?.tournamentId ?? '$tournamentId')} {...rest}>
      {children}
    </a>
  ),
}));

const A = '1b9c3d40-5e6f-4a71-8b92-a3c4d5e6f701';
const B = '2c0d4e51-6f70-4b82-9ca3-b4d5e6f70812';
const reply = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;
function fakeServer(handler: Handler, role: 'platform_admin' | 'organiser' = 'organiser') {
  const m = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(url, 'http://localhost').pathname;
    if (path === '/api/auth/get-session') return reply(200, { session: { id: 's' }, user: { email: 'sprava@example.test', role, approvalStatus: 'approved' } });
    return handler(path, { ...init, method: init.method ?? (input instanceof Request ? input.method : 'GET') });
  });
  vi.stubGlobal('fetch', m);
  return m;
}

function renderWith(ui: React.ReactNode, client = new QueryClient()) {
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const rows = [
  { id: A, name: 'Vianočný turnaj Senec', date: '2026-12-29', venue: 'Senec', status: 'Draft' },
  { id: B, name: 'Jesenný pohár Trnava', date: '2026-10-10', venue: 'Trnava', status: 'Completed' },
];

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, '', '/admin');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ADM-011: the console tournament list', () => {
  it('ADM-011 AC1: the list shows each tournament with its date, venue and state, and a link that chooses it', async () => {
    fakeServer((path) => (path === '/api/admin/tournaments' ? reply(200, { tournaments: rows }) : reply(404, { code: 'NOT_FOUND' })));
    renderWith(<TournamentsScreen />);
    const list = await screen.findByRole('list', { name: 'Vaše turnaje' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Vianočný turnaj Senec');
    expect(items[0]).toHaveTextContent('29. decembra 2026');
    expect(items[0]).toHaveTextContent('Senec');
    expect(items[0]).toHaveTextContent('Koncept');
    expect(items[1]).toHaveTextContent('Ukončený');
    expect(within(items[0]).getByRole('link', { name: 'Spravovať turnaj Vianočný turnaj Senec' })).toHaveAttribute('href', `/admin/t/${A}/setup`);
    expect(screen.getByRole('link', { name: /Nový turnaj/ })).toHaveAttribute('href', '/admin/new');
    // An organiser's list carries no owner.
    expect(screen.queryByText(/Organizátor:/)).toBeNull();
  });

  it('ADM-010 AC1: a platform admin\'s list names each tournament\'s owner by email, or says it has none', async () => {
    fakeServer(
      (path) =>
        path === '/api/admin/tournaments'
          ? reply(200, { tournaments: [{ ...rows[0], ownerEmail: 'organizator@example.test' }, { ...rows[1], ownerEmail: null }] })
          : reply(404, { code: 'NOT_FOUND' }),
      'platform_admin',
    );
    renderWith(<TournamentsScreen />);
    expect(await screen.findByText('Organizátor: organizator@example.test')).toBeInTheDocument();
    expect(screen.getByText('Bez organizátora')).toBeInTheDocument();
  });

  it('ADM-011 AC1: an empty list says so, and a failed read says so with a retry', async () => {
    fakeServer(() => reply(200, { tournaments: [] }));
    renderWith(<TournamentsScreen />);
    expect(await screen.findByText('Zatiaľ tu nie je žiadny turnaj')).toBeInTheDocument();
    cleanup();
    fakeServer(() => reply(500, { code: 'INTERNAL_ERROR' }));
    renderWith(<TournamentsScreen />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Zoznam turnajov sa nepodarilo načítať.');
    expect(screen.getByRole('button', { name: 'Skúsiť znova' })).toBeInTheDocument();
  });

  it('ADM-012 AC1 AC2 AC6: a Draft offers delete, a Completed one archive, an Archived one unarchive to a platform admin only', async () => {
    expect(actionsFor('Draft', false)).toEqual(['delete']);
    expect(actionsFor('Running', true)).toEqual([]);
    expect(actionsFor('Completed', false)).toEqual(['archive']);
    expect(actionsFor('Archived', false)).toEqual([]);
    expect(actionsFor('Archived', true)).toEqual(['unarchive']);
    fakeServer((path) => (path === '/api/admin/tournaments' ? reply(200, { tournaments: rows }) : reply(404, { code: 'NOT_FOUND' })));
    renderWith(<TournamentsScreen />);
    expect(await screen.findByRole('link', { name: 'Vymazať turnaj Vianočný turnaj Senec' })).toHaveAttribute('href', `/admin/t/${A}/delete`);
    expect(screen.getByRole('link', { name: 'Archivovať turnaj Jesenný pohár Trnava' })).toHaveAttribute('href', `/admin/t/${B}/archive`);
  });

  it('ADM-012 AC3: after an action the list says what was done and the line takes the focus', async () => {
    fakeServer(() => reply(200, { tournaments: [] }));
    renderWith(<TournamentsScreen done="archive" />);
    const line = screen.getByText('Turnaj je archivovaný.');
    expect(line).toHaveTextContent('Turnaj je archivovaný.');
    expect(line).toHaveFocus();
  });
});

describe('ADM-011 AC2: creating a tournament', () => {
  it('ADM-011 AC2: the form checks the fields, posts them and opens the new tournament\'s setup', async () => {
    const m = fakeServer((path, init) =>
      path === '/api/admin/tournaments' && init.method === 'POST' ? reply(201, { id: A, name: 'Vianočný turnaj Senec', date: '2026-12-29', venue: 'Senec', status: 'Draft' }) : reply(404, { code: 'NOT_FOUND' }),
    );
    renderWith(<CreateTournamentScreen />);
    expect(screen.getByRole('heading', { level: 1, name: 'Nový turnaj' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Vytvoriť turnaj' }));
    expect(m.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'POST')).toBe(false);
    fireEvent.change(screen.getByLabelText(/NÁZOV TURNAJA/), { target: { value: '  Vianočný turnaj Senec ' } });
    fireEvent.change(screen.getByLabelText(/MIESTO KONANIA/), { target: { value: 'Senec' } });
    fireEvent.change(screen.getByLabelText(/DÁTUM ZAČIATKU/), { target: { value: '2026-12-29' } });
    fireEvent.click(screen.getByRole('button', { name: 'Vytvoriť turnaj' }));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/admin/t/$tournamentId/setup', params: { tournamentId: A } }));
    const post = m.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'POST')!;
    expect(String(post[0])).toContain('/api/admin/tournaments');
    expect(JSON.parse(String((post[1] as RequestInit).body))).toEqual({ name: 'Vianočný turnaj Senec', venue: 'Senec', date: '2026-12-29' });
  });

  it('ADM-011 AC2: a pending account is refused and nothing is opened', async () => {
    fakeServer(() => reply(403, { code: 'ACCOUNT_PENDING' }));
    renderWith(<CreateTournamentScreen />);
    fireEvent.change(screen.getByLabelText(/NÁZOV TURNAJA/), { target: { value: 'Vianočný turnaj Senec' } });
    fireEvent.change(screen.getByLabelText(/MIESTO KONANIA/), { target: { value: 'Senec' } });
    fireEvent.change(screen.getByLabelText(/DÁTUM ZAČIATKU/), { target: { value: '2026-12-29' } });
    fireEvent.click(screen.getByRole('button', { name: 'Vytvoriť turnaj' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Turnaj sa nevytvoril.');
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});

describe('ADM-012: the confirmation screens', () => {
  const setup = (status: string) => ({ name: 'Vianočný turnaj Senec', venue: 'Senec', date: '2026-12-29', status, refereePinSet: false, settings: {}, version: 'v1' });

  it('ADM-012 AC3: the confirmation names the tournament and the action runs only on the confirm button, on the chosen tournament', async () => {
    window.history.replaceState(null, '', `/admin/t/${A}/delete`);
    const m = fakeServer((path, init) => {
      if (path === `/api/admin/t/${A}/tournament`) return reply(200, setup('Draft'));
      if (path === `/api/admin/tournaments/${A}` && init.method === 'DELETE') return reply(200, { ok: true });
      return reply(404, { code: 'NOT_FOUND' });
    });
    renderWith(<TournamentActionScreen tournamentId={A} action="delete" />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Vymazať turnaj?' })).toBeInTheDocument();
    expect(screen.getAllByText(/Vianočný turnaj Senec/).length).toBeGreaterThan(0);
    expect(screen.getByText('29. decembra 2026 · Senec · Koncept')).toBeInTheDocument();
    expect(m.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'DELETE')).toBe(false);
    expect(screen.getByRole('link', { name: 'Zrušiť' })).toHaveAttribute('href', '/admin');
    fireEvent.click(screen.getByRole('button', { name: 'Áno, vymazať turnaj' }));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith({ to: '/admin', search: { done: 'delete' } }));
  });

  it('ADM-012 AC6: a delete of a tournament with players is refused and says why; nothing is left', async () => {
    window.history.replaceState(null, '', `/admin/t/${A}/delete`);
    fakeServer((path) => {
      if (path === `/api/admin/t/${A}/tournament`) return reply(200, setup('Draft'));
      if (path === `/api/admin/tournaments/${A}`) return reply(409, { code: 'INVALID_STATE', field: 'players' });
      return reply(404, { code: 'NOT_FOUND' });
    });
    renderWith(<TournamentActionScreen tournamentId={A} action="delete" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Áno, vymazať turnaj' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('V turnaji sú hráči');
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('ADM-012 AC1 AC2: archiving in the wrong state and an organiser\'s unarchive are refused and said', async () => {
    window.history.replaceState(null, '', `/admin/t/${A}/archive`);
    fakeServer((path) => {
      if (path === `/api/admin/t/${A}/tournament`) return reply(200, setup('Running'));
      if (path.startsWith(`/api/admin/tournaments/${A}/archive`)) return reply(409, { code: 'INVALID_STATE', field: 'status' });
      return reply(404, { code: 'NOT_FOUND' });
    });
    renderWith(<TournamentActionScreen tournamentId={A} action="archive" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Áno, archivovať' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Turnaj je v stave Prebieha, preto sa to teraz nedá.');
    cleanup();
    window.history.replaceState(null, '', `/admin/t/${A}/unarchive`);
    fakeServer((path) => {
      if (path === `/api/admin/t/${A}/tournament`) return reply(200, setup('Archived'));
      if (path.startsWith(`/api/admin/tournaments/${A}/unarchive`)) return reply(403, { code: 'FORBIDDEN' });
      return reply(404, { code: 'NOT_FOUND' });
    });
    renderWith(<TournamentActionScreen tournamentId={A} action="unarchive" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Áno, obnoviť' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Obnoviť turnaj z archívu môže len správca platformy.');
    expect(mockNavigate).not.toHaveBeenCalled();
  });
});

describe('ADM-011 AC3: choosing another tournament', () => {
  it('ADM-011 AC3: the previous tournament\'s cached answers are dropped; the session and the list are kept', () => {
    const client = new QueryClient();
    for (const key of [['admin', 'setup'], ['admin', 'players', 'x'], ['admin', 'session'], ['admin', 'user'], ['admin', 'platform-admin'], ['admin', 'tournaments'], ['public', 'tournament']]) {
      client.setQueryData(key, 1);
    }
    dropTournamentAnswers(client);
    const kept = client.getQueryCache().getAll().map((q) => q.queryKey.join('/')).sort();
    expect(kept).toEqual(['admin/platform-admin', 'admin/session', 'admin/tournaments', 'admin/user', 'public/tournament']);
  });
});
