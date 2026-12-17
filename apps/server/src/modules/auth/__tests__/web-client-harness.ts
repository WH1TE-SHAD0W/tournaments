import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { vi } from 'vitest';
import { createApp } from '../../../app.js';
import { type Db } from '../../../lib/db.js';
import { createTestDatabase } from '../../../lib/test-db.js';
import { seedAdmins } from '../seed.js';

/**
 * Shared set-up of the tests that run the admin screens' own request code
 * (apps/web/src/features/admin/auth-api.ts) against the real server: a real database, the real app, seeded
 * accounts. Only `fetch` is replaced by an adapter that sends the request to the app and keeps cookies like a
 * browser. Made-up credentials only.
 */
export const ORIGIN = 'http://localhost:3000';
export const EMAIL = 'admin.jedna@example.test';
export const PASSWORD = 'test-password-not-real-1';
export const EMAIL_TWO = 'admin.dva@example.test';
export const PASSWORD_TWO = 'test-password-not-real-2';
export const NEW_PASSWORD = 'new-test-password-not-real';

/** The functions of the web client that the tests call; each branch of the stack adds its own. */
export type WebClient = Record<string, (...args: never[]) => Promise<unknown>> & { MIN_PASSWORD_LENGTH?: number };

async function loadClient(): Promise<WebClient> {
  const file = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../../../web/src/features/admin/auth-api.ts');
  // A variable path: the server's compiler must not follow it into the web app.
  return (await import(/* @vite-ignore */ pathToFileURL(file).href)) as WebClient;
}

export function createHarness() {
  let db: Db;
  let cleanup: () => Promise<void>;
  let app: ReturnType<typeof createApp>;
  const state = {
    client: undefined as unknown as WebClient,
    resetUrls: new Map<string, string>(),
    verifyUrls: new Map<string, string>(),
    /** A browser's cookies; a "reload" keeps them, a new browser starts empty. */
    jar: new Map<string, string>(),
    ipCounter: 0,
  };
  const savedOrigin = process.env.APP_ORIGIN;

  const browserFetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = String(input);
    const headers = new Headers(init.headers);
    headers.set('origin', ORIGIN);
    headers.set('cf-connecting-ip', `10.30.0.${(state.ipCounter % 250) + 1}`);
    if (state.jar.size) headers.set('cookie', [...state.jar].map(([k, v]) => `${k}=${v}`).join('; '));
    const res = await app.request(`${ORIGIN}${url}`, { method: init.method ?? 'GET', headers, body: init.body as string | undefined });
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(';');
      const eq = pair.indexOf('=');
      const name = pair.slice(0, eq);
      const value = pair.slice(eq + 1);
      if (value === '' || /max-age=0/i.test(line)) state.jar.delete(name);
      else state.jar.set(name, value);
    }
    return res;
  };

  return {
    state,
    browserFetch,
    get app() {
      return app;
    },
    get db() {
      return db;
    },
    async start() {
      process.env.APP_ORIGIN = ORIGIN;
      ({ db, cleanup } = await createTestDatabase());
      app = createApp({
        db,
        staticDir: '/nonexistent-static-dir',
        authSettings: {
          appOrigin: ORIGIN,
          mail: {
            async sendPasswordReset(to, url) {
              state.resetUrls.set(to, url);
            },
            async sendVerification(to, url) {
              state.verifyUrls.set(to, url);
            },
          },
        },
      });
      await seedAdmins(db, {
        ADMIN_1_EMAIL: EMAIL,
        ADMIN_1_PASSWORD: PASSWORD,
        ADMIN_1_NAME: 'Admin Jedna',
        ADMIN_2_EMAIL: EMAIL_TWO,
        ADMIN_2_PASSWORD: PASSWORD_TWO,
      });
      state.client = await loadClient();
    },
    /** After each test: a new browser, a new address. */
    afterEach() {
      vi.unstubAllGlobals();
      state.jar = new Map();
      state.ipCounter += 1;
    },
    async stop() {
      if (savedOrigin === undefined) delete process.env.APP_ORIGIN;
      else process.env.APP_ORIGIN = savedOrigin;
      await cleanup();
    },
    useBrowser() {
      vi.stubGlobal('fetch', browserFetch);
    },
  };
}
