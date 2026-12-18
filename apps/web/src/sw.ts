/**
 * The service worker for the app shell (PLT-010 AC2, #196).
 *
 * Built into `/sw.js` by the `shellWorker` plugin in `vite.config.ts`, which puts the build's shell
 * (its version and file list) on `self.__SHELL__` before this code. It has no imports: the plugin
 * only strips the types, it does not bundle.
 *
 * - Install: the shell files (the page, JS, CSS, fonts, icons, manifest) go into one cache named
 *   after the build; the new worker takes over at once, with no prompt.
 * - Activate: every other shell cache (an older build's) is deleted, then the open pages are claimed.
 * - Fetch: a page load goes to the network first and falls back to the cached page only when the
 *   network fails; a shell file comes from the cache. Nothing fetched at run time is ever stored, so
 *   no API answer, no live data, no token and no name reaches the cache. The API, the WebSocket,
 *   health, the personal link and the admin's e-mailed links are never touched at all.
 * - Every request it makes itself carries `referrerPolicy: 'no-referrer'` (PRV-005).
 */

export interface ShellManifest {
  /** Changes whenever any shell file changes. */
  version: string;
  /** Same-origin paths, `/index.html` included. */
  files: string[];
}

export const CACHE_PREFIX = 'rally-shell-';
export const SHELL_PAGE = '/index.html';

/** Paths the worker never answers, caches or falls back for (their own exact path or below it). */
export const BYPASS_PATHS = [
  '/api',
  '/ws',
  '/health',
  // The personal link `/player?token=…` (REG-003).
  '/player',
  // The admin's e-mailed links carry a token in the address (ADM-001).
  '/admin/reset-password',
  '/admin/verify-email',
  '/register/confirmation',
  '/sw.js',
] as const;

export function cacheNameFor(version: string): string {
  return `${CACHE_PREFIX}${version}`;
}

/** The pages of a tournament's site (`/t/<id>/…`, #1030) that carry a token in the address. */
export const TOURNAMENT_BYPASS_PATHS = ['/player', '/register/confirmation'] as const;

const TOURNAMENT_PAGE = /^\/t\/[^/]+(\/.*)$/;

function under(pathname: string, paths: readonly string[]): boolean {
  return paths.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function isBypassed(pathname: string): boolean {
  if (under(pathname, BYPASS_PATHS)) return true;
  const inTournament = TOURNAMENT_PAGE.exec(pathname);
  return inTournament !== null && under(inTournament[1]!, TOURNAMENT_BYPASS_PATHS);
}

export type FetchDecision = 'bypass' | 'page' | 'shell-file';

/**
 * What the worker does with one request. Only same-origin GETs are ever considered; a page load
 * outside the bypass list may fall back to the cached page; a GET of a shell file is served from the
 * cache. Everything else goes to the network untouched.
 */
export function decide(
  request: { method: string; url: string; mode: string },
  origin: string,
  shellFiles: ReadonlySet<string>,
): FetchDecision {
  if (request.method !== 'GET') return 'bypass';
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return 'bypass';
  }
  if (url.origin !== origin) return 'bypass';
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'bypass';
  if (isBypassed(url.pathname)) return 'bypass';
  if (request.mode === 'navigate') return 'page';
  if (url.search === '' && shellFiles.has(url.pathname)) return 'shell-file';
  return 'bypass';
}

/** The caches an older build left behind: ours by prefix, never another app's. */
export function staleCaches(keys: readonly string[], current: string): string[] {
  return keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== current);
}

// ---- The worker itself, wired into a scope so the tests can pass a fake one. ----

interface ExtendableEventLike {
  waitUntil(p: Promise<unknown>): void;
}
interface FetchEventLike extends ExtendableEventLike {
  request: Request;
  respondWith(r: Promise<Response>): void;
}
export interface WorkerScope {
  location: { origin: string };
  caches: CacheStorage;
  fetch: (input: Request) => Promise<Response>;
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void> };
  addEventListener(type: 'install' | 'activate', listener: (e: ExtendableEventLike) => void): void;
  addEventListener(type: 'fetch', listener: (e: FetchEventLike) => void): void;
}

function ownRequest(path: string, origin: string): Request {
  return new Request(new URL(path, origin).href, {
    referrerPolicy: 'no-referrer',
    credentials: 'same-origin',
    // Skip the HTTP cache so the new build's files are the ones stored.
    cache: 'reload',
  });
}

export function installShellWorker(scope: WorkerScope, shell: ShellManifest): void {
  const current = cacheNameFor(shell.version);
  const files = new Set(shell.files);
  const origin = scope.location.origin;

  scope.addEventListener('install', (event) => {
    event.waitUntil(
      (async () => {
        const cache = await scope.caches.open(current);
        await cache.addAll(shell.files.map((f) => ownRequest(f, origin)));
        await scope.skipWaiting();
      })(),
    );
  });

  scope.addEventListener('activate', (event) => {
    event.waitUntil(
      (async () => {
        const keys = await scope.caches.keys();
        await Promise.all(staleCaches(keys, current).map((k) => scope.caches.delete(k)));
        await scope.clients.claim();
      })(),
    );
  });

  scope.addEventListener('fetch', (event) => {
    const decision = decide(event.request, origin, files);
    if (decision === 'bypass') return;
    const request = event.request;
    if (decision === 'page') {
      event.respondWith(
        scope.fetch(request).catch(async () => {
          const cached = await (await scope.caches.open(current)).match(SHELL_PAGE);
          return cached ?? Response.error();
        }),
      );
      return;
    }
    event.respondWith(
      (async () => {
        const cached = await (await scope.caches.open(current)).match(new URL(request.url).pathname);
        return cached ?? scope.fetch(request);
      })(),
    );
  });
}

// In the built `/sw.js` only: the plugin sets `__SHELL__` and the worker scope has `skipWaiting`.
const scope = globalThis as unknown as Partial<WorkerScope> & { __SHELL__?: ShellManifest };
if (scope.__SHELL__ && typeof scope.skipWaiting === 'function') {
  installShellWorker(scope as WorkerScope, scope.__SHELL__);
}
