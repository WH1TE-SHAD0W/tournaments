// @vitest-environment node
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { createApp as CreateApp } from '../../../../../server/src/app';
import type { createTestDatabase as CreateTestDatabase } from '../../../../../server/src/lib/test-db';

// The real shell, the real router tree, the real typed client, the real server (createApp) and a real
// Postgres database: the header shows what GET /api/public/tournament says. Only the browser (jsdom) is
// set up by hand, because the server's modules need plain node (as in register-real-server.test.tsx).

/** The jsdom globals this file borrows; removed again in afterAll. */
const JSDOM_GLOBALS = ['window', 'self', 'document', 'navigator', 'localStorage', 'HTMLElement', 'Element', 'Node', 'Event', 'MouseEvent', 'KeyboardEvent', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame'];

type Database = Awaited<ReturnType<typeof CreateTestDatabase>>;
let database: Database;
let app: ReturnType<typeof CreateApp>;
let rtl: typeof import('@testing-library/react');
let makeRouter: (path: string) => unknown;
let RouterProvider: typeof import('@tanstack/react-router').RouterProvider;
let QueryClientProvider: typeof import('@tanstack/react-query').QueryClientProvider;
let QueryClient: typeof import('@tanstack/react-query').QueryClient;
const requested: string[] = [];
let oldDbUrl: string | undefined;

beforeAll(async () => {
  oldDbUrl = process.env.DATABASE_URL;
  const { createApp } = await import('../../../../../server/src/app');
  const { createTestDatabase } = await import('../../../../../server/src/lib/test-db');
  const { tournaments } = await import('../../../../../server/src/modules/tournament/schema');
  database = await createTestDatabase();
  process.env.DATABASE_URL = database.connectionString;
  await database.db.insert(tournaments).values({
    name: 'Rally — Slovenský pohár',
    date: '2026-12-29',
    venue: 'Bratislava',
    status: 'Running',
    refereePinHash: 'hash',
  });
  app = createApp({ db: database.db });

  const jsdomName: string = 'jsdom';
  const { JSDOM } = (await import(jsdomName)) as { JSDOM: new (html: string, options: object) => { window: Record<string, unknown> } };
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
  for (const name of JSDOM_GLOBALS) {
    Object.defineProperty(globalThis, name, { value: dom.window[name], configurable: true, writable: true });
  }
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  rtl = await import('@testing-library/react');
  rtl.configure({ asyncUtilTimeout: 15_000 }); // the first request to a cold server is slow
  await import('@/lib/i18n');
  ({ RouterProvider } = await import('@tanstack/react-router'));
  ({ QueryClientProvider, QueryClient } = await import('@tanstack/react-query'));
  const { createRouter, createMemoryHistory } = await import('@tanstack/react-router');
  const { routeTree } = await import('../../../routeTree.gen');
  makeRouter = (path) => createRouter({ routeTree, history: createMemoryHistory({ initialEntries: [path] }) });

  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    requested.push(url);
    if (url.startsWith('/api/public/tournament')) return app.request(url, init);
    return new Response('{}', { status: 404 });
  });
}, 60_000);

afterEach(() => rtl.cleanup());

afterAll(async () => {
  vi.unstubAllGlobals();
  // The workers are shared between files (isolate: false): give back the globals this file took from jsdom.
  for (const name of JSDOM_GLOBALS) delete (globalThis as Record<string, unknown>)[name];
  delete (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
  if (oldDbUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = oldDbUrl;
  await database.cleanup();
}, 60_000);

describe('DSH-001 AC1: the public shell on the real server', () => {
  it('DSH-001 AC1: / opens the Tables tab; the header shows name, place and date of GET /api/public/tournament; the five tabs are there, no login', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    rtl.render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={makeRouter('/') as never} />
      </QueryClientProvider>,
    );
    const { screen, waitFor, within } = rtl;
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Rally — Slovenský pohár'));
    const header = screen.getByRole('banner').parentElement!;
    expect(header.textContent).toContain('Bratislava');
    expect(header.textContent).toContain('29. 12. 2026');
    expect(header.textContent).toContain('NAŽIVO');

    const tabs = within(screen.getByRole('navigation', { name: 'Pohľady prehľadu' }));
    expect(tabs.getAllByRole('link').map((a) => a.textContent)).toEqual(['Stoly', 'Zápasy', 'Skupiny', 'Play-off', 'Hráč']);
    expect(tabs.getByRole('link', { name: 'Stoly' }).getAttribute('aria-current')).toBe('page');
    expect(requested.some((u) => u.startsWith('/api/public/tournament'))).toBe(true);
    // PRV-001: nothing about age or sex is asked for or shown
    expect(requested.every((u) => !/age|sex|player/i.test(u))).toBe(true);
  }, 30_000);
});
