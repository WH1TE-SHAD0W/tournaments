// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createMemoryHistory, createRouter } from '@tanstack/react-router';
import { routeTree } from '@/routeTree.gen';
import { NotFoundScreen } from '../../tournament-site/NotFoundScreen';
import { organiserSessionOptions, setOrganiserSession } from '../../admin/organiser-session';
import '@/lib/i18n';

// DSH-014 (#1399): the real route tree, with the browser's `fetch` faked.
let session: unknown = null;
let signOutStatus = 200;
const requests: string[] = [];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  session = null;
  signOutStatus = 200;
  requests.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const path = new URL(url, 'http://localhost').pathname;
    requests.push(path);
    if (path === '/api/auth/get-session') return session === 'fails' ? json({ code: 'INTERNAL_ERROR' }, 500) : json(session);
    if (path === '/api/auth/sign-out') return json(signOutStatus === 200 ? { success: true } : {}, signOutStatus);
    if (path === '/api/public/tournaments') return json({ tournaments: [] });
    return json({ code: 'NOT_FOUND' }, 404);
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const ORGANISER = { session: { id: 's' }, user: { id: 'u', name: 'Správca Test' } };

function renderAt(path: string) {
  window.history.replaceState(null, '', path);
  const router = createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [path] }), defaultNotFoundComponent: NotFoundScreen });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
  return { router, queryClient };
}

/** The entries of the wide row and of the phone menu; CSS shows one of the two. */
const entries = () =>
  ['.sign-in-links-wide', '.sign-in-menu-list'].map((row) =>
    [...document.querySelectorAll(`header ${row} :is(a, button)`)].map((el) => [el.textContent, el.getAttribute('href')]));
const SIGNED_OUT = [['Turnaje', '/turnaje'], ['Návod', '/navod'], ['Pre organizátorov', '/admin/sign-in']];
const SIGNED_IN = [['Turnaje', '/turnaje'], ['Návod', '/navod'], ['Konzola', '/admin'], ['Odhlásiť sa', null]];

describe('DSH-014 the platform header', () => {
  it.each(['/', '/turnaje', '/navod', '/tables'])(
    'DSH-014 AC1, AC2, AC4: %s without a session links to the list, the manual and the organisers\' sign-in, with no referee or buffet entry',
    async (path) => {
      renderAt(path);
      await waitFor(() => expect(requests).toContain('/api/auth/get-session'));
      expect(entries()).toEqual([SIGNED_OUT, SIGNED_OUT]);
      expect(document.querySelector('header .brand')?.getAttribute('href')).toBe('/');
    },
  );

  it('DSH-014 AC1: the link of the page being shown is marked as current', async () => {
    renderAt('/navod');
    await waitFor(() => expect(document.querySelector('header a[href="/navod"]')).not.toBeNull());
    const current = [...document.querySelectorAll('header .sign-in-links-wide a[aria-current="page"]')].map((a) => a.textContent);
    expect(current).toEqual(['Návod']);
    cleanup();
    // The not-found screen under the manual's address is not the manual.
    renderAt('/navod/xyz');
    await waitFor(() => expect(document.querySelector('header a[href="/navod"]')).not.toBeNull());
    expect(document.querySelector('header a[aria-current="page"]')).toBeNull();
  });

  it('DSH-014 AC2, DSH-015 AC3, AC4: with an organiser session it offers the console and a sign-out that ends the session and stays on the page', async () => {
    session = ORGANISER;
    const { router } = renderAt('/navod');
    await waitFor(() => expect(entries()).toEqual([SIGNED_IN, SIGNED_IN]));
    session = null;
    fireEvent.click(document.querySelector('header .sign-in-links-wide button')!);
    await waitFor(() => expect(entries()).toEqual([SIGNED_OUT, SIGNED_OUT]));
    expect(requests.filter((p) => p === '/api/auth/sign-out')).toHaveLength(1);
    expect(router.state.location.pathname).toBe('/navod');
  });

  it('DSH-014 AC5: after a sign-out the keyboard focus stays in the header: on the organiser link, or on the "Menu"', async () => {
    for (const [row, next] of [['.sign-in-links-wide', '.sign-in-links-wide a[href="/admin/sign-in"]'], ['.sign-in-menu-list', '.sign-in-summary']] as const) {
      session = ORGANISER;
      renderAt('/navod');
      await waitFor(() => expect(entries()[0]).toEqual(SIGNED_IN));
      document.querySelector<HTMLDetailsElement>('.sign-in-menu')!.open = true;
      const button = document.querySelector<HTMLButtonElement>(`header ${row} button`)!;
      button.focus();
      fireEvent.click(button);
      await waitFor(() => expect(entries()[0]).toEqual(SIGNED_OUT));
      expect(document.activeElement).toBe(document.querySelector(`header ${next}`));
      cleanup();
    }
  });

  it('DSH-015 AC5: a failed sign-out keeps the session and the entries, and says so', async () => {
    session = ORGANISER;
    signOutStatus = 500;
    renderAt('/navod');
    await waitFor(() => expect(entries()[0]).toEqual(SIGNED_IN));
    fireEvent.click(document.querySelector('header .sign-in-links-wide button')!);
    expect((await screen.findByRole('alert')).textContent).toBe('Odhlásenie sa nepodarilo. Skúste to znova.');
    expect(entries()).toEqual([SIGNED_IN, SIGNED_IN]);
  });

  it('DSH-014 AC3: a failed check reads as signed out, and the check is the header\'s only request', async () => {
    session = 'fails';
    const { queryClient } = renderAt('/navod');
    await waitFor(() => expect(queryClient.getQueryData(organiserSessionOptions().queryKey)).toBe(false));
    expect(entries()[0]).toEqual(SIGNED_OUT);
    expect(requests).toEqual(['/api/auth/get-session']);
  });

  it('DSH-014 AC3: a sign-in or sign-out elsewhere in this tab changes the header at once', async () => {
    const { queryClient } = renderAt('/navod');
    await waitFor(() => expect(queryClient.getQueryData(organiserSessionOptions().queryKey)).toBe(false));
    setOrganiserSession(queryClient, true);
    await waitFor(() => expect(entries()[0]).toEqual(SIGNED_IN));
    setOrganiserSession(queryClient, false);
    await waitFor(() => expect(entries()[0]).toEqual(SIGNED_OUT));
  });
});
