import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { shellWorker } from '../vite.config';
import {
  CACHE_PREFIX,
  cacheNameFor,
  decide,
  installShellWorker,
  staleCaches,
  type ShellManifest,
  type WorkerScope,
} from './sw';

const ORIGIN = 'https://rally.example.test';

/** An in-memory CacheStorage that records every write. */
class FakeCache {
  entries = new Map<string, Response>();
  added: Request[] = [];
  puts = 0;
  async addAll(requests: Request[]) {
    for (const r of requests) {
      this.added.push(r);
      this.entries.set(new URL(r.url).pathname, new Response(`body of ${new URL(r.url).pathname}`));
    }
  }
  async put() {
    this.puts += 1;
  }
  async match(key: string) {
    return this.entries.get(key)?.clone();
  }
}

class FakeCaches {
  stores = new Map<string, FakeCache>();
  async open(name: string) {
    if (!this.stores.has(name)) this.stores.set(name, new FakeCache());
    return this.stores.get(name)!;
  }
  async keys() {
    return [...this.stores.keys()];
  }
  async delete(name: string) {
    return this.stores.delete(name);
  }
}

type Listener = (e: unknown) => void;

function fakeScope(online = true) {
  const listeners = new Map<string, Listener>();
  const caches = new FakeCaches();
  const fetched: Request[] = [];
  const state = { online, skipped: false, claimed: false };
  const scope = {
    location: { origin: ORIGIN },
    caches: caches as unknown as CacheStorage,
    fetch: async (r: Request) => {
      fetched.push(r);
      if (!state.online) throw new TypeError('Failed to fetch');
      return new Response('from network');
    },
    skipWaiting: async () => {
      state.skipped = true;
    },
    clients: {
      claim: async () => {
        state.claimed = true;
      },
    },
    addEventListener: (type: string, l: Listener) => listeners.set(type, l),
  } as unknown as WorkerScope;

  async function lifecycle(type: 'install' | 'activate') {
    const waits: Promise<unknown>[] = [];
    listeners.get(type)!({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
  }

  /** Dispatches a fetch; returns the worker's answer, or undefined when it let the request through. */
  async function request(url: string, init: { method?: string; mode?: string } = {}) {
    let answer: Promise<Response> | undefined;
    const req = new Request(url, { method: init.method ?? 'GET' });
    Object.defineProperty(req, 'mode', { value: init.mode ?? 'cors' });
    listeners.get('fetch')!({
      request: req,
      respondWith: (r: Promise<Response>) => {
        answer = r;
      },
      waitUntil: () => undefined,
    });
    return answer ? await answer : undefined;
  }

  return { scope, caches, fetched, state, lifecycle, request };
}

const SHELL: ShellManifest = {
  version: 'build-one',
  files: [
    '/index.html',
    '/assets/index-abc.js',
    '/assets/index-abc.css',
    '/assets/geist-latin-wght-normal-abc.woff2',
    '/icon-512x512.png',
    '/apple-touch-icon.png',
    '/manifest.webmanifest',
  ],
};

function allPuts(caches: FakeCaches) {
  return [...caches.stores.values()].reduce((n, c) => n + c.puts, 0);
}

describe('PLT-010 AC2: the service worker caches the app shell', () => {
  it('PLT-010 AC2: install caches every shell file (page, JS, CSS, fonts, icons, manifest) under this build', async () => {
    const w = fakeScope();
    installShellWorker(w.scope, SHELL);
    await w.lifecycle('install');

    const cache = w.caches.stores.get(cacheNameFor('build-one'))!;
    expect([...cache.entries.keys()].sort()).toEqual([...SHELL.files].sort());
    expect(w.state.skipped).toBe(true);
  });

  it('PLT-010 AC2: the worker\'s own requests send no referrer and skip the HTTP cache', async () => {
    const w = fakeScope();
    installShellWorker(w.scope, SHELL);
    await w.lifecycle('install');
    const cache = w.caches.stores.get(cacheNameFor('build-one'))!;
    for (const r of cache.added) {
      expect(r.referrerPolicy).toBe('no-referrer');
      expect(r.cache).toBe('reload');
      expect(new URL(r.url).origin).toBe(ORIGIN);
    }
  });

  it('PLT-010 AC2: shell files are answered from the cache, even offline', async () => {
    const w = fakeScope(false);
    installShellWorker(w.scope, SHELL);
    await w.lifecycle('install');
    const res = await w.request(`${ORIGIN}/assets/index-abc.js`);
    expect(await res!.text()).toBe('body of /assets/index-abc.js');
    expect(w.fetched).toHaveLength(0);
  });

  it('PLT-010 AC2: a page load goes to the network first and is never stored', async () => {
    const w = fakeScope(true);
    installShellWorker(w.scope, SHELL);
    await w.lifecycle('install');
    const res = await w.request(`${ORIGIN}/groups`, { mode: 'navigate' });
    expect(await res!.text()).toBe('from network');
    expect(allPuts(w.caches)).toBe(0);
  });

  it('PLT-010 AC2: offline, a page load falls back to the cached shell page', async () => {
    const w = fakeScope(false);
    installShellWorker(w.scope, SHELL);
    await w.lifecycle('install');
    const res = await w.request(`${ORIGIN}/tables`, { mode: 'navigate' });
    expect(await res!.text()).toBe('body of /index.html');
  });
});

describe('PLT-010 AC2: API, WebSocket, auth and personal-link requests are never cached', () => {
  const never = [
    ['an API read', `${ORIGIN}/api/public/tables`, 'cors'],
    ['the API root', `${ORIGIN}/api`, 'cors'],
    ['an auth call', `${ORIGIN}/api/auth/get-session`, 'cors'],
    ['the WebSocket', `${ORIGIN}/ws`, 'websocket'],
    ['health', `${ORIGIN}/health`, 'cors'],
    ['the personal link', `${ORIGIN}/player?token=synthetic-token`, 'navigate'],
    ['a password-reset link', `${ORIGIN}/admin/reset-password?token=synthetic-token`, 'navigate'],
    ['an e-mail check link', `${ORIGIN}/admin/verify-email?token=synthetic-token`, 'navigate'],
    ['an old confirmation link', `${ORIGIN}/register/confirmation/synthetic-token`, 'navigate'],
    ["a tournament's personal link (#1030)", `${ORIGIN}/t/t1/player?token=synthetic-token`, 'navigate'],
    ["a tournament's old confirmation link (#1030)", `${ORIGIN}/t/t1/register/confirmation/synthetic-token`, 'navigate'],
    ['the worker script', `${ORIGIN}/sw.js`, 'cors'],
  ] as const;

  for (const [what, url, mode] of never) {
    it(`PLT-010 AC2: ${what} is neither answered nor stored by the worker`, async () => {
      const w = fakeScope(true);
      installShellWorker(w.scope, SHELL);
      await w.lifecycle('install');
      expect(await w.request(url, { mode })).toBeUndefined();
      expect(w.fetched).toHaveLength(0);
      expect(allPuts(w.caches)).toBe(0);
    });
  }

  it('PLT-010 AC2: offline, the personal link gets no cached page (the browser answers)', async () => {
    const w = fakeScope(false);
    installShellWorker(w.scope, SHELL);
    await w.lifecycle('install');
    expect(await w.request(`${ORIGIN}/player?token=synthetic-token`, { mode: 'navigate' })).toBeUndefined();
  });

  it('PLT-010 AC2: writes, other origins and unknown files are let through', () => {
    const files = new Set(SHELL.files);
    expect(decide({ method: 'POST', url: `${ORIGIN}/api/referee/taps`, mode: 'cors' }, ORIGIN, files)).toBe('bypass');
    expect(decide({ method: 'POST', url: `${ORIGIN}/index.html`, mode: 'cors' }, ORIGIN, files)).toBe('bypass');
    expect(decide({ method: 'GET', url: 'https://challenges.cloudflare.com/turnstile/v0/api.js', mode: 'no-cors' }, ORIGIN, files)).toBe('bypass');
    expect(decide({ method: 'GET', url: `${ORIGIN}/assets/not-in-this-build.js`, mode: 'cors' }, ORIGIN, files)).toBe('bypass');
    expect(decide({ method: 'GET', url: `${ORIGIN}/assets/index-abc.js?x=1`, mode: 'cors' }, ORIGIN, files)).toBe('bypass');
    expect(decide({ method: 'GET', url: `${ORIGIN}/assets/index-abc.js`, mode: 'cors' }, ORIGIN, files)).toBe('shell-file');
    expect(decide({ method: 'GET', url: `${ORIGIN}/admin/players`, mode: 'navigate' }, ORIGIN, files)).toBe('page');
    expect(decide({ method: 'GET', url: `${ORIGIN}/players`, mode: 'navigate' }, ORIGIN, files)).toBe('page');
  });
});

describe('PLT-010 AC2: a new build replaces the old shell cleanly', () => {
  it('PLT-010 AC2: activating a new build deletes the old shell cache and claims open pages, with no prompt', async () => {
    const w = fakeScope();
    installShellWorker(w.scope, SHELL);
    await w.lifecycle('install');
    await w.lifecycle('activate');

    const next = fakeScope();
    // The same browser storage: the new worker sees the old build's cache and another app's cache.
    next.caches.stores = w.caches.stores;
    next.caches.stores.set('another-app', new FakeCache());
    installShellWorker(next.scope, { ...SHELL, version: 'build-two', files: ['/index.html', '/assets/index-def.js'] });
    await next.lifecycle('install');
    expect(next.state.skipped).toBe(true);
    await next.lifecycle('activate');

    expect([...next.caches.stores.keys()].sort()).toEqual(['another-app', cacheNameFor('build-two')]);
    expect(next.state.claimed).toBe(true);

    next.state.online = false;
    const old = await next.request(`${ORIGIN}/assets/index-abc.js`);
    expect(old).toBeUndefined();
    const fresh = await next.request(`${ORIGIN}/assets/index-def.js`);
    expect(await fresh!.text()).toBe('body of /assets/index-def.js');
  });

  it('PLT-010 AC2: only this app\'s older shell caches count as stale', () => {
    expect(staleCaches([`${CACHE_PREFIX}a`, `${CACHE_PREFIX}b`, 'other'], `${CACHE_PREFIX}b`)).toEqual([`${CACHE_PREFIX}a`]);
  });

  it('PLT-010 AC2: the build lists every shell file and gives changed contents a new version', async () => {
    const publicDir = mkdtempSync(join(tmpdir(), 'rally-public-'));
    try {
      writeFileSync(join(publicDir, 'icon-512x512.png'), 'png');
      writeFileSync(join(publicDir, 'manifest.webmanifest'), '{}');

      async function build(js: string) {
        const plugin = shellWorker();
        (plugin.configResolved as (c: { publicDir: string }) => void)({ publicDir });
        const emitted: { fileName: string; source: string }[] = [];
        const bundle = {
          'index.html': { type: 'asset', source: '<html></html>' },
          'assets/index-abc.js': { type: 'chunk', code: js },
          'assets/index-abc.js.map': { type: 'asset', source: '{}' },
          'assets/index-abc.css': { type: 'asset', source: 'body{}' },
          'assets/geist-abc.woff2': { type: 'asset', source: new Uint8Array([1, 2]) },
        };
        await (plugin.generateBundle as (this: unknown, o: unknown, b: unknown) => Promise<void>).call(
          { emitFile: (f: { fileName: string; source: string }) => emitted.push(f) },
          {},
          bundle,
        );
        expect(emitted).toHaveLength(1);
        expect(emitted[0]!.fileName).toBe('sw.js');
        const first = emitted[0]!.source.split('\n')[0]!;
        const shell = JSON.parse(first.replace(/^self\.__SHELL__ = /, '').replace(/;$/, '')) as ShellManifest;
        return { shell, source: emitted[0]!.source };
      }

      const one = await build('console.log(1)');
      expect(one.shell.files).toEqual([
        '/assets/geist-abc.woff2',
        '/assets/index-abc.css',
        '/assets/index-abc.js',
        '/icon-512x512.png',
        '/index.html',
        '/manifest.webmanifest',
      ]);
      expect(one.source).toContain('installShellWorker');
      expect(one.source).not.toMatch(/^\s*(export|import)\s/m);

      expect((await build('console.log(1)')).shell.version).toBe(one.shell.version);
      expect((await build('console.log(2)')).shell.version).not.toBe(one.shell.version);
    } finally {
      rmSync(publicDir, { recursive: true, force: true });
    }
  });
});
