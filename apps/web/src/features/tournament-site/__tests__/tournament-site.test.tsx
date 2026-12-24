// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider, createBrowserHistory, createMemoryHistory, createRouter } from '@tanstack/react-router';
import { routeTree } from '@/routeTree.gen';
import { router as appRouter } from '@/router';
import { NotFoundScreen } from '../NotFoundScreen';
import '@/lib/i18n';

// DSH-010 and ADM-013 item 4 (#1030): the real route tree, with the browser's `fetch` faked. Tournament `t-archived`
// exists (archived, ADM-012 item 1), `t-deleted` is answered 404 like an unknown or deleted id.
const requests: string[] = [];
// What `GET /api/public/tournaments` (DSH-009) lists; PLT-014 item 2 redirects the old global routes only for one.
let publicList: Array<{ id: string; name: string; venue: string; date: string }> = [];

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

beforeEach(() => {
  requests.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const path = new URL(url, 'http://localhost').pathname;
    requests.push(path);
    if (path === '/api/public/tournaments/t-archived') {
      return json({ id: 't-archived', name: 'Vianočný turnaj', date: '2026-12-29', venue: 'Bratislava', status: 'archived' });
    }
    if (path === '/api/public/tournaments') return json({ tournaments: publicList });
    if (path.startsWith('/api/public/tournaments/')) return json({ error: 'NOT_FOUND' }, 404);
    return json({ error: 'NOT_FOUND' }, 404);
  }));
});

afterEach(() => {
  publicList = [];
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

function renderAt(path: string, opts: { browser?: boolean } = {}) {
  // The page's tournament is read from the address, as in the browser (lib/tournament-path.ts).
  window.history.replaceState(null, '', path);
  const router = createRouter({
    routeTree,
    // The admin guard reads the page asked for from the address bar, so its tests move the real (jsdom) one.
    history: opts.browser ? createBrowserHistory() : createMemoryHistory({ initialEntries: [path] }),
    defaultNotFoundComponent: NotFoundScreen,
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
  return router;
}

describe('DSH-010: an unknown tournament shows a not-found screen', () => {
  it('DSH-010 AC1: a page of an unknown or deleted tournament shows only the not-found screen', async () => {
    renderAt('/t/t-deleted/tables');
    expect(await screen.findByRole('heading', { name: 'Turnaj sa nenašiel' })).toBeTruthy();
    // It reveals nothing else: no tabs, no tournament header, and no call to the tournament's own endpoints.
    expect(screen.queryByRole('navigation', { name: 'Pohľady prehľadu' })).toBeNull();
    // (the header's organiser session check, DSH-014 item 3, is not about the tournament).
    expect(requests).toEqual(['/api/public/tournaments/t-deleted', '/api/auth/get-session']);
  });

  it('DSH-010 AC1: the referee and registration pages of an unknown tournament show it too', async () => {
    renderAt('/t/t-deleted/referee/pin');
    expect(await screen.findByRole('heading', { name: 'Turnaj sa nenašiel' })).toBeTruthy();
    expect(screen.queryByLabelText(/PIN/)).toBeNull();
    cleanup();
    renderAt('/t/t-deleted/register?t=test-key-not-real');
    expect(await screen.findByRole('heading', { name: 'Turnaj sa nenašiel' })).toBeTruthy();
  });

  it('DSH-010 AC1: an id the server can never accept is not found without a request', async () => {
    renderAt('/t/%3Cscript%3E/tables');
    expect(await screen.findByRole('heading', { name: 'Turnaj sa nenašiel' })).toBeTruthy();
    expect(requests.filter((p) => p.startsWith('/api/public/tournaments/'))).toEqual([]);
  });

  it('DSH-010 AC2: an archived tournament is not "not found": its pages keep working', async () => {
    renderAt('/t/t-archived/referee/pin');
    expect(await screen.findByRole('button', { name: 'Pokračovať k stolom' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Turnaj sa nenašiel' })).toBeNull();
  });

  it('DSH-010 AC3: the not-found screen links to /turnaje', async () => {
    renderAt('/t/t-deleted/tv');
    const link = await screen.findByRole('link', { name: 'Zoznam turnajov' });
    expect(link.getAttribute('href')).toBe('/turnaje');
  });
});

describe('ADM-013 item 4: the old routes without a tournament show the not-found screen', () => {
  // `/register`, `/player` and `/referee` moved to PLT-014 item 2 (below); the rest still show the not-found screen.
  it.each(['/tv', '/tables', '/matches', '/groups', '/playoffs', '/player-view', '/referee/pin'])(
    'ADM-013 AC4: %s shows the not-found screen and is not redirected',
    async (path) => {
      const router = renderAt(path);
      expect(await screen.findByRole('heading', { name: 'Turnaj sa nenašiel' })).toBeTruthy();
      expect(router.state.location.href).toBe(path);
      // The old address calls no endpoint: nothing about any tournament is fetched for it.
      // Only the header's organiser session check (DSH-014 item 3).
      expect(requests).toEqual(['/api/auth/get-session']);
    },
  );

  it('ADM-013 AC4: the app router shows the not-found screen for every address that is no page', () => {
    expect(appRouter.options.defaultNotFoundComponent).toBe(NotFoundScreen);
  });
});

describe('PLT-014 item 2: the old global routes go to the one active tournament, otherwise to the list', () => {
  const ONE = { id: 't-archived', name: 'Vianočný turnaj', venue: 'Bratislava', date: '2026-12-29' };

  it.each([
    ['/referee', '/t/t-archived/referee'],
    ['/register?t=test-key-not-real', '/t/t-archived/register?t=test-key-not-real'],
    ['/player?token=tok_synthetic_0000', '/t/t-archived/player?token=tok_synthetic_0000'],
  ])('PLT-014 AC2: with exactly one active tournament %s goes to %s, keeping the query', async (from, to) => {
    publicList = [ONE];
    const router = renderAt(from);
    await waitFor(() => expect(router.state.location.href).toBe(to));
    // The old address is replaced, so Back does not return to it.
    expect(router.history.length).toBe(1);
  });

  it.each(['/referee', '/register?t=test-key-not-real', '/player?token=tok_synthetic_0000'])(
    'PLT-014 AC2: with several or no active tournaments %s opens the tournament list and never guesses',
    async (from) => {
      for (const list of [[ONE, { ...ONE, id: 't-two', name: 'Jarný turnaj' }], []]) {
        publicList = list;
        const router = renderAt(from);
        await waitFor(() => expect(router.state.location.pathname).toBe('/turnaje'));
        cleanup();
      }
    },
  );

  it('PLT-014 AC2: a failed list answer opens the tournament list too', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: 'INTERNAL_ERROR' }, 500)));
    const router = renderAt('/referee');
    await waitFor(() => expect(router.state.location.pathname).toBe('/turnaje'));
  });
});

describe('PLT-014 items 1, 3 and 5: each tournament has its buffet and admin sign-in routes', () => {
  /** The session check answers "signed out" (Better Auth's get-session answers null). */
  function signedOut() {
    const base = vi.mocked(fetch);
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (new URL(url, 'http://localhost').pathname === '/api/auth/get-session') return json(null);
      return base(input, init);
    }));
  }

  it('PLT-014 AC1, AC5: /t/<id>/buffet opens the buffet page of that tournament and shows no data', async () => {
    renderAt('/t/t-archived/buffet');
    expect(await screen.findByRole('heading', { level: 1, name: 'Prihlásenie do bufetu' })).toBeTruthy();
    // Only the tournament's existence, the buffet session and the header's organiser session (DSH-015) are asked; without a session no player or refreshment
    // data is read (BUF-004 item 4).
    expect([...requests].sort()).toEqual(['/api/auth/get-session', '/api/buffet/t/t-archived/session', '/api/public/tournaments/t-archived']);
  });

  it('PLT-014 AC1, AC5: /t/<id>/admin is the admin sign-in with that tournament chosen', async () => {
    signedOut();
    const router = renderAt('/t/t-archived/admin', { browser: true });
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/sign-in'));
    expect(router.state.location.search).toEqual({ next: '/admin/t/t-archived/setup' });
  });

  it.each(['/t/t-deleted/buffet', '/t/t-deleted/admin', '/t/t-deleted/referee'])(
    'PLT-014 AC3: %s of an unknown or deleted tournament shows the not-found screen',
    async (path) => {
      const router = renderAt(path);
      expect(await screen.findByRole('heading', { name: 'Turnaj sa nenašiel' })).toBeTruthy();
      expect(router.state.location.href).toBe(path);
    },
  );

  it('PLT-014 AC2: a signed-out visit to /admin with exactly one active tournament signs in to the tournament list', async () => {
    publicList = [{ id: 't-archived', name: 'Vianočný turnaj', venue: 'Bratislava', date: '2026-12-29' }];
    signedOut();
    const router = renderAt('/admin', { browser: true });
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/sign-in'));
    expect(router.state.location.search).toEqual({ next: '/admin' });
    // The list of public tournaments is not asked for `/admin`.
    expect(requests).not.toContain('/api/public/tournaments');
  });

  it('PLT-014 AC2: with several active tournaments a signed-out /admin signs in to the tournament list, never guessing', async () => {
    publicList = [
      { id: 't-archived', name: 'Vianočný turnaj', venue: 'Bratislava', date: '2026-12-29' },
      { id: 't-two', name: 'Jarný turnaj', venue: 'Košice', date: '2027-03-01' },
    ];
    signedOut();
    const router = renderAt('/admin', { browser: true });
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/sign-in'));
    expect(router.state.location.search).toEqual({ next: '/admin' });
  });
});

describe('DSH-012: the tournament header links to the list, the manual and the sign-ins', () => {
  it('DSH-012 AC1, AC4: a tournament page shows "Turnaje", "Návod", "Bufet", "Rozhodca" and "Admin" as plain links, in that order', async () => {
    renderAt('/t/t-archived/buffet');
    await screen.findByRole('heading', { level: 1, name: 'Prihlásenie do bufetu' });
    // The wide row and the phone menu are both in the page; CSS shows one of them (checked in e2e/sign-in-links.spec.ts).
    for (const row of ['.sign-in-links-wide', '.sign-in-menu-list']) {
      const links = [...document.querySelectorAll(`header ${row} a`)].map((a) => [a.textContent, a.getAttribute('href')]);
      expect(links).toEqual([
        ['Turnaje', '/turnaje'],
        ['Návod', '/navod'],
        ['Bufet', '/t/t-archived/buffet'],
        ['Rozhodca', '/t/t-archived/referee'],
        ['Admin', '/t/t-archived/admin'],
      ]);
    }
  });

  it('DSH-012 AC2: one "Menu" replaces "Prihlásenie"; it closes when an entry is picked and on Escape', async () => {
    renderAt('/t/t-archived/buffet');
    await screen.findByRole('heading', { level: 1, name: 'Prihlásenie do bufetu' });
    expect(document.querySelector('summary[aria-label="Prihlásenie"]')).toBeNull();
    const menu = document.querySelector<HTMLDetailsElement>('details.sign-in-menu')!;
    const summary = menu.querySelector<HTMLElement>('summary[aria-label="Menu"]')!;
    menu.open = true;
    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(menu.open).toBe(false);
    expect(document.activeElement).toBe(summary);
    menu.open = true;
    fireEvent.click(menu.querySelector('a[data-sign-in="buffet"]')!);
    expect(menu.open).toBe(false);
  });

  it.each(['/t/t-archived/tables', '/t/t-archived/register', '/t/t-archived/register/confirmation', '/t/t-archived/referee/pin', '/t/t-archived/buffet'])(
    'DSH-012 AC1: the logo of %s opens the start page',
    async (path) => {
      renderAt(path);
      await waitFor(() => expect(document.querySelector('header .brand')).not.toBeNull());
      expect(document.querySelector('header .brand')!.getAttribute('href')).toBe('/');
    },
  );

  it.each(['/', '/turnaje'])('DSH-012 AC5: %s belongs to no tournament and shows no tournament sign-in links (its own header is DSH-014)', async (path) => {
    renderAt(path);
    await waitFor(() => expect(document.querySelector('main')).not.toBeNull());
    expect(screen.queryByRole('link', { name: 'Bufet' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Rozhodca' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Admin' })).toBeNull();
  });
});

describe('PLT-014 item 4 and DSH-012 item 3: registration per tournament; the links stay after sign-in', () => {
  it('PLT-014 AC4: registration stays linked per tournament (/t/<id>/register)', async () => {
    const router = renderAt('/t/t-archived/register');
    await waitFor(() => expect(router.state.location.pathname).toBe('/t/t-archived/register'));
    expect(router.state.matches.some((m) => m.routeId === '/t/$tournamentId/register')).toBe(true);
  });

  it('DSH-012 AC3: a signed-in admin opening "Admin" lands in that tournament\'s console, not on the sign-in screen', async () => {
    const base = vi.mocked(fetch);
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (new URL(url, 'http://localhost').pathname === '/api/auth/get-session') {
        return json({ session: { id: 's' }, user: { id: 'u', name: 'Správca Test', approvalStatus: 'approved' } });
      }
      return base(input, init);
    }));
    const router = renderAt('/t/t-archived/admin', { browser: true });
    await waitFor(() => expect(router.state.location.pathname).toBe('/admin/t/t-archived/setup'));
    await new Promise((r) => setTimeout(r, 100));
    expect(router.state.location.pathname).toBe('/admin/t/t-archived/setup');
  });
});

describe('PLT-014 item 2: the signed-in /admin and a stalled list', () => {
  it('PLT-014 AC2: a signed-in admin at /admin keeps the tournament list, even with exactly one active tournament', async () => {
    publicList = [{ id: 't-archived', name: 'Vianočný turnaj', venue: 'Bratislava', date: '2026-12-29' }];
    const base = vi.mocked(fetch);
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (new URL(url, 'http://localhost').pathname === '/api/auth/get-session') {
        return json({ session: { id: 's' }, user: { id: 'u', name: 'Správca Test', approvalStatus: 'approved' } });
      }
      return base(input, init);
    }));
    const router = renderAt('/admin', { browser: true });
    await new Promise((r) => setTimeout(r, 200));
    expect(router.state.location.pathname).toBe('/admin');
  });

  it('PLT-014 AC2: a list that does not answer in time counts as "several or none" and never guesses', async () => {
    vi.stubGlobal('fetch', vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('timeout', 'TimeoutError')));
    })));
    const { fetchSoleTournamentId } = await import('../../start/public-tournaments');
    expect(await fetchSoleTournamentId(30)).toBeNull();
  });
});
