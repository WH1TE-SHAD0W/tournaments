// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryHistory, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import '@/lib/i18n';
import type { PinRole } from '@/lib/pin-session-marker';
import { RefereeShell } from '../../referee/RefereeShell';
import { SignInLinks } from '../SignInLinks';
import { useSignedIn } from '../use-signed-in';

// DSH-015 (#1400): the sign-outs of a tournament header, with the real router and API client and the browser's `fetch`
// faked. Synthetic data only.
const T = 't-odhlas';
const NOTE = `rally_pin_session:${T}`;
let organiser = false;
let signOutAnswer: () => Response;
const posts: string[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  organiser = false;
  signOutAnswer = () => json({ success: true });
  posts.length = 0;
  localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const path = new URL(url, 'http://localhost').pathname;
    if (path === '/api/auth/get-session') return json(organiser ? { session: { id: 's' }, user: { id: 'u', name: 'Správca Test' } } : null);
    if ((init?.method ?? 'GET') === 'POST') {
      posts.push(path);
      return signOutAnswer();
    }
    return json({ code: 'NOT_FOUND' }, 404);
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

function PublicPage({ held }: { held?: PinRole }) {
  const signedIn = useSignedIn(T);
  return (
    <>
      <SignInLinks tournamentId={T} held={held} />
      <p>{signedIn === false ? 'Registrácia' : 'bez registrácie'}</p>
    </>
  );
}

function renderPage(page: ReactNode, path = `/t/${T}/tables`) {
  window.history.replaceState(null, '', path);
  const root = createRootRoute();
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: '/t/$tournamentId/referee/pin', component: () => <h1>PIN obrazovka</h1> }),
      createRoute({ getParentRoute: () => root, path: '$', component: () => page }),
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><RouterProvider router={router as never} /></QueryClientProvider>);
  return { router, client };
}

const labels = (list: string) => [...document.querySelectorAll(`${list} button`)].map((b) => b.textContent);
const ROW = '.sign-out-menu-list';
const MENU = '.sign-in-menu-list';
const entry = (name: string, list = ROW) => [...document.querySelectorAll<HTMLButtonElement>(`${list} button`)].find((b) => b.textContent === name)!;
const REFEREE = 'Odhlásiť sa (rozhodca)';
const BUFFET = 'Odhlásiť sa (bufet)';
const ADMIN = 'Odhlásiť sa (admin)';

describe('DSH-015: the sign-outs in a tournament header', () => {
  it('DSH-015 AC1: without a session there is no entry and no "Odhlásiť sa" menu', async () => {
    renderPage(<PublicPage />);
    await screen.findByText('Registrácia');
    expect(labels(ROW)).toEqual([]);
    expect(labels(MENU)).toEqual([]);
    expect(document.querySelector('.sign-out-menu')).toBeNull();
  });

  it.each([['referee', REFEREE], ['buffet', BUFFET]] as const)(
    'DSH-015 AC1, AC2, AC6: a noted %s session and an organiser session give two entries, named by role, last in both menus',
    async (role, label) => {
      localStorage.setItem(NOTE, role);
      organiser = true;
      renderPage(<PublicPage />);
      await waitFor(() => expect(labels(ROW)).toEqual([label, ADMIN]));
      expect(labels(MENU)).toEqual([label, ADMIN]);
      expect(document.querySelector('.sign-in-links-wide')!.lastElementChild!.querySelector('summary')!.textContent).toBe('Odhlásiť sa');
      expect(document.querySelector(MENU)!.lastElementChild!.textContent).toBe(ADMIN);
    },
  );

  it('DSH-015 AC1: a session of another tournament gives no entry', async () => {
    localStorage.setItem('rally_pin_session:t-iny', 'referee');
    renderPage(<PublicPage />);
    await screen.findByText('Registrácia');
    expect(labels(ROW)).toEqual([]);
  });

  it('DSH-015 AC6: the session the page has seen counts without a note, and replaces a note of the other PIN role', async () => {
    renderPage(<PublicPage held="buffet" />);
    await waitFor(() => expect(labels(ROW)).toEqual([BUFFET]));
    cleanup();
    localStorage.setItem(NOTE, 'referee');
    renderPage(<PublicPage held="buffet" />);
    await waitFor(() => expect(labels(ROW)).toEqual([BUFFET]));
  });

  it('DSH-015 AC3, AC4: the referee sign-out ends only that session, stays on the page, and the registration part follows at once', async () => {
    localStorage.setItem(NOTE, 'referee');
    const { router } = renderPage(<PublicPage />);
    await waitFor(() => expect(labels(ROW)).toEqual([REFEREE]));
    expect(screen.getByText('bez registrácie')).toBeTruthy();
    fireEvent.click(entry(REFEREE));
    await screen.findByText('Registrácia');
    expect(posts).toEqual([`/api/referee/t/${T}/signout`]);
    expect(localStorage.getItem(NOTE)).toBeNull();
    expect(labels(MENU)).toEqual([]);
    expect(router.state.location.pathname).toBe(`/t/${T}/tables`);
  });

  it('DSH-015 AC3: the buffet and the organiser sign-outs each leave the other session', async () => {
    localStorage.setItem(NOTE, 'buffet');
    organiser = true;
    renderPage(<PublicPage />);
    await waitFor(() => expect(labels(ROW)).toEqual([BUFFET, ADMIN]));
    fireEvent.click(entry(ADMIN, MENU));
    await waitFor(() => expect(labels(ROW)).toEqual([BUFFET]));
    expect(posts).toEqual(['/api/auth/sign-out']);
    expect(localStorage.getItem(NOTE)).toBe('buffet');
    cleanup();
    organiser = true;
    renderPage(<PublicPage />);
    await waitFor(() => expect(labels(ROW)).toEqual([BUFFET, ADMIN]));
    fireEvent.click(entry(BUFFET));
    await waitFor(() => expect(labels(ROW)).toEqual([ADMIN]));
    expect(posts).toEqual(['/api/auth/sign-out', `/api/buffet/t/${T}/signout`]);
  });

  it.each([
    [REFEREE, 'a server error', () => json({ code: 'INTERNAL_ERROR' }, 500)],
    [REFEREE, 'no connection', () => { throw new TypeError('network lost'); }],
    [REFEREE, 'a page of the venue\'s Wi-Fi', () => new Response('<html></html>', { status: 200 })],
    [BUFFET, 'a server error', () => json({ code: 'INTERNAL_ERROR' }, 500)],
    [ADMIN, 'a server error', () => json({ code: 'INTERNAL_ERROR' }, 500)],
  ])('DSH-015 AC5: %s with %s changes nothing and says so, until a menu opens again', async (label, _why, answer) => {
    localStorage.setItem(NOTE, label === BUFFET ? 'buffet' : 'referee');
    organiser = label === ADMIN;
    signOutAnswer = answer as () => Response;
    renderPage(<PublicPage />);
    await waitFor(() => expect(entry(label)).toBeTruthy());
    const before = labels(ROW);
    fireEvent.click(entry(label));
    expect((await screen.findByRole('alert')).textContent).toBe('Odhlásenie sa nepodarilo. Skúste to znova.');
    expect(labels(ROW)).toEqual(before);
    expect(localStorage.getItem(NOTE)).not.toBeNull();
    const menu = document.querySelector<HTMLDetailsElement>('.sign-in-menu')!;
    menu.open = true;
    fireEvent(menu, new Event('toggle'));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('DSH-015 AC2: the keyboard focus stays in the header when the last entry goes', async () => {
    localStorage.setItem(NOTE, 'referee');
    renderPage(<PublicPage />);
    await waitFor(() => expect(entry(REFEREE)).toBeTruthy());
    document.querySelector<HTMLDetailsElement>('.sign-out-menu')!.open = true;
    entry(REFEREE).focus();
    fireEvent.click(entry(REFEREE));
    await waitFor(() => expect(document.querySelector('.sign-out-menu')).toBeNull());
    expect(document.activeElement).toBe(document.querySelector('.sign-in-links-wide [data-sign-in="admin"]'));
  });

  it('SCO-001 AC8, DSH-015 AC4: from a referee page the sign-out opens the PIN screen and drops the referee data', async () => {
    const { router, client } = renderPage(<RefereeShell signedIn>Zápasy</RefereeShell>, `/t/${T}/referee`);
    client.setQueryData(['referee', 'matches'], { tables: [], rest: [] });
    await waitFor(() => expect(entry(REFEREE)).toBeTruthy());
    fireEvent.click(entry(REFEREE));
    await screen.findByRole('heading', { name: 'PIN obrazovka' });
    expect(router.state.location.pathname).toBe(`/t/${T}/referee/pin`);
    expect(posts).toEqual([`/api/referee/t/${T}/signout`]);
    await waitFor(() => expect(client.getQueryData(['referee', 'matches'])).toBeUndefined());
  });
});
