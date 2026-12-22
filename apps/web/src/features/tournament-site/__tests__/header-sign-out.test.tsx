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
import { resetSignOutOutbox } from '../../referee/sign-out-outbox';
import { tapStoreKey, writeStoredTaps } from '../../referee/tap-store';
import { getDeviceId } from '@/lib/device';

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
  resetSignOutOutbox();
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

describe('SCO-013 items 5 to 7 and DSH-015 item 5 (#1443): what a sign-out does with waiting actions', () => {
  const WARNING = 'Niektoré akcie sa nepodarilo odoslať, preto boli zahodené. Skontroluj skóre zápasu.';
  const storeTap = () =>
    writeStoredTaps(localStorage, tapStoreKey('m-ina', getDeviceId()), { version: 2, taps: [{ requestId: 'req-ina-1', seq: 4, side: 'B' }] });

  it('SCO-013 AC5: a stored tap goes out before the sign-out, with its request id; nothing is discarded and no warning shows', async () => {
    localStorage.setItem(NOTE, 'referee');
    storeTap();
    const sent: string[] = [];
    const fetchMock = vi.mocked(fetch);
    const original = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input, init) => {
      const path = new URL(String(input), 'http://localhost').pathname;
      if (path.endsWith('/tap')) {
        sent.push(`tap ${(init?.headers as Record<string, string>)['X-Request-ID']}`);
        return json({ tap: { seq: 4, version: 3, currentSet: 1, points: [1, 3], sets: [0, 0], server: 'A', setFinished: false, matchWon: false } });
      }
      if (path.endsWith('/signout')) sent.push('signout');
      return original(input, init);
    });
    renderPage(<PublicPage />);
    await waitFor(() => expect(labels(ROW)).toEqual([REFEREE]));
    fireEvent.click(entry(REFEREE));
    await screen.findByText('Registrácia');
    expect(sent).toEqual(['tap req-ina-1', 'signout']);
    expect(localStorage.getItem(tapStoreKey('m-ina', getDeviceId()))).toBeNull();
    expect(screen.queryByText(WARNING)).toBeNull();
  });

  it('SCO-013 AC5, AC7: a tap the server refuses is discarded once the sign-out succeeds, and the header of a page that stays shows the one warning', async () => {
    localStorage.setItem(NOTE, 'referee');
    storeTap();
    const fetchMock = vi.mocked(fetch);
    const original = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input, init) =>
      new URL(String(input), 'http://localhost').pathname.endsWith('/tap') ? json({ code: 'MATCH_LOCKED' }, 409) : original(input, init));
    renderPage(<PublicPage />);
    await waitFor(() => expect(labels(ROW)).toEqual([REFEREE]));
    fireEvent.click(entry(REFEREE));
    expect((await screen.findByRole('alert')).textContent).toBe(WARNING);
    expect(posts).toEqual([`/api/referee/t/${T}/signout`]);
    expect(localStorage.getItem(tapStoreKey('m-ina', getDeviceId()))).toBeNull();
  });

  it('SCO-013 AC5, DSH-015 AC5: when the sign-out fails nothing is discarded: the taps and the session stay and only the failure shows', async () => {
    localStorage.setItem(NOTE, 'referee');
    storeTap();
    signOutAnswer = () => json({ code: 'SERVER' }, 500);
    const fetchMock = vi.mocked(fetch);
    const original = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input, init) =>
      new URL(String(input), 'http://localhost').pathname.endsWith('/tap') ? json({ code: 'MATCH_LOCKED' }, 409) : original(input, init));
    renderPage(<PublicPage />);
    await waitFor(() => expect(labels(ROW)).toEqual([REFEREE]));
    fireEvent.click(entry(REFEREE));
    expect((await screen.findByRole('alert')).textContent).toBe('Odhlásenie sa nepodarilo. Skúste to znova.');
    expect(screen.queryByText(WARNING)).toBeNull();
    expect(localStorage.getItem(tapStoreKey('m-ina', getDeviceId()))).not.toBeNull();
    expect(localStorage.getItem(NOTE)).toBe('referee');
  });

  it.each([
    ['a 200 without the server\'s success', () => json({})],
    ['a 204 from something in between', () => new Response(null, { status: 204 })],
    ['an HTML page of the venue Wi-Fi', () => new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } })],
  ])('DSH-015 AC5, ADM-001: the organiser sign-out counts only the expected success, not %s', async (_name, answer) => {
    organiser = true;
    signOutAnswer = answer;
    renderPage(<PublicPage />);
    await waitFor(() => expect(labels(ROW)).toEqual([ADMIN]));
    fireEvent.click(entry(ADMIN));
    expect((await screen.findByRole('alert')).textContent).toBe('Odhlásenie sa nepodarilo. Skúste to znova.');
    expect(labels(ROW)).toEqual([ADMIN]);
  });
});
