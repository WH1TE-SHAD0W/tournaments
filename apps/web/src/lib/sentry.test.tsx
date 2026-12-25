// @vitest-environment jsdom
import { createElement } from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Sentry from '@sentry/react';
import {
  type AnyRoute,
  type AnyRootRoute,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router';
import {
  dropEarlyReports,
  flushEarlyReports,
  initSentry,
  reactRootOptions,
  startEarlyCapture,
} from './sentry';
import { api, RpcError, RpcNetworkError } from './rpc';
import { REPORT_COUNT_KEY } from './sentry-limit';
import { redactText, scrubBreadcrumb, scrubEvent, scrubUrl } from './sentry-scrub';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Synthetic: not a real key, a real project or a real host.
const TEST_DSN = 'https://testkey@ingest.example.test/1';
const TOKEN = 'a3f9c2d7e1b4580f6a3f9c2d7e1b4580';
const NAME = 'Ján Novák';

let bodies: string[] = [];

function transport(options: Parameters<typeof Sentry.createTransport>[0]) {
  return Sentry.createTransport(options, async (request) => {
    bodies.push(
      typeof request.body === 'string' ? request.body : new TextDecoder().decode(request.body),
    );
    return { statusCode: 200 };
  });
}

/** Parse every envelope item the SDK actually sent. */
function sentEvents(): Array<Record<string, unknown>> {
  const events: Array<Record<string, unknown>> = [];
  for (const body of bodies) {
    for (const line of body.split('\n')) {
      try {
        const parsed = JSON.parse(line) as Record<string, unknown>;
        if ('exception' in parsed || 'message' in parsed || 'request' in parsed) {
          events.push(parsed);
        }
      } catch {
        // header lines that are not JSON objects
      }
    }
  }
  return events;
}

beforeEach(() => {
  bodies = [];
  localStorage.clear();
});

afterEach(async () => {
  await Sentry.close();
});

function start(): void {
  expect(initSentry({ dsn: TEST_DSN }, { transport })).toBe(true);
}

describe('PLT-006 AC1: SPA Sentry set-up (SPA half)', () => {
  it('PLT-006 AC1: without a DSN Sentry stays completely off', async () => {
    expect(initSentry({}, { transport })).toBe(false);
    expect(initSentry({ dsn: null }, { transport })).toBe(false); // the server said: not set up
    expect(initSentry({ dsn: '   ' }, { transport })).toBe(false);
    expect(initSentry({ dsn: 'not a url' }, { transport })).toBe(false);
    expect(initSentry({ dsn: 'http://testkey@ingest.example.test/1' }, { transport })).toBe(
      false,
    );
    Sentry.captureException(new Error('x'));
    await Sentry.flush(500);
    expect(Sentry.getClient()).toBeUndefined();
    expect(bodies).toHaveLength(0);
  });

  it('PLT-006 AC1: with a DSN the client has no default integrations, replay, tracing or session', () => {
    start();
    const names = Sentry.getClient()!
      .getOptions()
      .integrations.map((i) => i.name)
      .sort();
    expect(names).toEqual(['Breadcrumbs', 'GlobalHandlers', 'HttpContext', 'LinkedErrors']);
    const options = Sentry.getClient()!.getOptions();
    // Item 7: errors only. Setting tracesSampleRate at all, even 0, turns span handling on.
    for (const name of Object.keys(options)) expect(name).not.toMatch(/^traces|replay|profil|logs|metrics/i);
  });
});

describe('PLT-006 AC2: beforeSend filter, inspected in the sent envelope (SPA half)', () => {
  it('PLT-006 AC2: names and tokens in message, exception value and transaction never leave', async () => {
    start();
    Sentry.withScope((scope) => {
      scope.setTransactionName(`/register/confirmation/${TOKEN}`);
      scope.setUser({ username: NAME, email: 'jan.novak@example.test' });
      scope.setTag('player', NAME);
      scope.setExtra('player', NAME);
      scope.setContext('player', { name: NAME, token: TOKEN });
      scope.setFingerprint([NAME]);
      Sentry.captureException(
        new Error(`Zlyhalo, token ${TOKEN} na /player?token=${TOKEN}&search=Novák`),
      );
    });
    Sentry.captureMessage(`bare ${TOKEN} a /hladat?search=Novák a jan.novak@example.test`);
    await Sentry.flush(2000);

    const events = sentEvents();
    expect(events).toHaveLength(2);
    const json = JSON.stringify(events);
    expect(json).not.toContain(TOKEN);
    expect(json).not.toContain('Novák');
    expect(json).not.toContain('jan.novak');
    expect(json).not.toContain('example.test/player');
    for (const event of events) {
      expect(event.user).toBeUndefined();
      expect(event.extra).toBeUndefined();
      expect(event.tags).toBeUndefined();
      expect(event.fingerprint).toBeUndefined();
      const contexts = (event.contexts ?? {}) as Record<string, unknown>;
      expect(contexts.player).toBeUndefined();
    }
  });

  it('PLT-006 AC2: cookies, bodies, query strings, headers, frame vars and abs_path are stripped', async () => {
    start();
    Sentry.captureEvent({
      message: 'x',
      request: {
        url: `https://app.example.test/player?token=${TOKEN}`,
        method: 'POST',
        cookies: { session: TOKEN },
        query_string: `token=${TOKEN}`,
        data: { name: NAME },
        headers: { Cookie: TOKEN, Referer: `https://app.example.test/player?token=${TOKEN}` },
      },
      exception: {
        values: [
          {
            type: 'Error',
            value: 'boom',
            mechanism: { type: 'generic', handled: true, data: { name: NAME } },
            stacktrace: {
              frames: [
                {
                  filename: `https://app.example.test/assets/a.js?t=${TOKEN}`,
                  abs_path: `https://app.example.test/register/confirmation/${TOKEN}`,
                  vars: { name: NAME, token: TOKEN },
                  lineno: 3,
                },
              ],
            },
          },
        ],
      },
    });
    await Sentry.flush(2000);
    const json = JSON.stringify(sentEvents());
    expect(json).not.toContain(TOKEN);
    expect(json).not.toContain('Novák');
    expect(json).not.toContain('"cookies"');
    expect(json).not.toContain('"data"');
    expect(json).not.toContain('"vars"');
    expect(json).toContain('/register/confirmation/[redacted]');
  });

  it('PLT-006 AC2: unknown event fields such as logentry are dropped, not passed through', () => {
    const out = scrubEvent({
      type: undefined,
      message: 'ok',
      logentry: { message: NAME },
      tags: { a: NAME },
      fingerprint: [NAME],
      foo: NAME,
    } as never);
    expect(JSON.stringify(out)).not.toContain('Novák');
    expect(out.message).toBe('ok');
  });
});

describe('PLT-006 AC2: free-text redaction', () => {
  it('PLT-006 AC2: the token in /player?token= and any query string never survive', () => {
    expect(scrubUrl(`https://app.example.test/player?token=${TOKEN}&x=1#frag`)).toBe('/player');
    expect(scrubUrl(`/player?t=${TOKEN}`)).toBe('/player');
    expect(redactText('fetch /api/search?search=Novák failed')).toBe('fetch /api/search failed');
    expect(redactText('https://app.example.test/x?q=Ján#a')).toBe('https://app.example.test/x');
    expect(redactText('vyhľadávanie ?search=Novák zlyhalo')).not.toContain('Novák');
  });

  it('PLT-006 AC2: token path segments and opaque runs are masked', () => {
    expect(scrubUrl(`/register/confirmation/${TOKEN}`)).toBe('/register/confirmation/[redacted]');
    expect(redactText(`kľúč ${TOKEN} neplatný`)).not.toContain(TOKEN);
  });

  it('PLT-006 AC2: a token with 9+ digits in a row is masked whole, phones still are', () => {
    const digitToken = 'abcdef1234567890abcdefabcdefabcd';
    const out = redactText(`kľúč ${digitToken} neplatný`);
    expect(out).toBe('kľúč [redacted-token] neplatný');
    expect(redactText('volal +421 900 123 456 dnes')).toBe('volal [redacted-phone] dnes');
    expect(redactText('volal 0900 123 456 dnes')).toBe('volal [redacted-phone] dnes');
  });

  it('PLT-006 AC2: emails with long unbroken parts are masked whole', () => {
    for (const email of [
      'jan.novak@stredna-priemyselna-skola.example',
      'maria.kovacova-schwarzenbergova@example.test',
    ]) {
      const out = redactText(`kontakt ${email} zlyhal`);
      expect(out).toBe('kontakt [redacted-email] zlyhal');
    }
  });

  it('PLT-006 AC2: a long hashed asset file name in a stack frame URL is kept', () => {
    const url = 'https://app.example.test/assets/RegistrationConfirmation-CaME0lOxAbCdEfGh.js?v=1';
    expect(scrubUrl(url)).toBe('/assets/RegistrationConfirmation-CaME0lOxAbCdEfGh.js');
    const out = scrubEvent({
      type: undefined,
      exception: { values: [{ stacktrace: { frames: [{ filename: url, lineno: 1 }] } }] },
    });
    expect(out.exception?.values?.[0]?.stacktrace?.frames?.[0]?.filename).toBe(
      '/assets/RegistrationConfirmation-CaME0lOxAbCdEfGh.js',
    );
  });

  it('PLT-006 AC2: JSON SyntaxError messages lose the quoted body snippet', () => {
    let message = '';
    try {
      JSON.parse(`{"name":"${NAME}","age":x}`);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).not.toBe('');
    expect(redactText(message)).not.toContain('Novák');
    expect(redactText(`Unexpected token 'N', "${NAME} je" is not valid JSON`)).not.toContain('Novák');
    expect(redactText('Unexpected token N in JSON at position 0')).not.toMatch(/token N /);
  });

  it('PLT-006 AC2: breadcrumbs drop console and click text and scrub URLs', () => {
    expect(scrubBreadcrumb({ category: 'console', message: NAME })).toBeNull();
    expect(scrubBreadcrumb({ category: 'ui.click', message: NAME })).toBeNull();
    const crumb = scrubBreadcrumb({
      category: 'fetch',
      message: `GET /x?search=Novák`,
      data: { url: `/api/x?token=${TOKEN}`, method: 'GET', body: NAME },
    });
    expect(JSON.stringify(crumb)).not.toContain('Novák');
    expect(JSON.stringify(crumb)).not.toContain(TOKEN);
    expect(crumb?.data).toEqual({ url: '/api/x', method: 'GET' });
  });
});

describe('PLT-006: record and request ids in reports (#1540)', () => {
  // The first has nine digits in a row across its groups, which looks like a phone number.
  const IDS = ['12345678-1234-4234-8234-123456789012', '7c9e6679-7425-40de-944b-e07fc1f90ae7'];

  it('PLT-006 AC2: a UUID in a breadcrumb address stays; a personal token is still masked', () => {
    for (const id of IDS) {
      const url = (address: string) => scrubBreadcrumb({ category: 'fetch', data: { url: address } })?.data?.url;
      expect(url(`/api/public/t/${id}/tables?token=${TOKEN}`)).toBe(`/api/public/t/${id}/tables`);
      expect(url(`/t/${id}/player/${TOKEN}`)).toBe(`/t/${id}/player/[redacted]`);
      expect(url(`/t/${id}/register/confirmation/${TOKEN}`)).toBe(`/t/${id}/register/confirmation/[redacted]`);
      // A place that holds a token is masked whatever is in it.
      expect(url(`/p/${id}`)).toBe('/p/[redacted]');
    }
  });

  it('PLT-006 AC2: a UUID in text stays; tokens, phones and text joined to a UUID are still masked', () => {
    for (const id of IDS) {
      expect(redactText(`table ${id} failed`)).toBe(`table ${id} failed`);
      expect(redactText(`${id} ${TOKEN} +421 900 123 456 ${id}`)).toBe(`${id} [redacted-token] [redacted-phone] ${id}`);
      expect(redactText(`x-${id}`)).toBe('[redacted-token]');
      expect(redactText(`/x?id=${id}`)).toBe('/x');
    }
  });

  it('PLT-006 AC1: the report of a failed API call carries the id of its request, also when another error wraps it', async () => {
    start();
    const [first, second] = IDS;
    Sentry.captureException(new RpcError(409, 'CONFLICT', undefined, undefined, { requestId: first }));
    Sentry.captureException(new Error('wrapped', { cause: new RpcNetworkError(true, second) }));
    Sentry.captureException(new TypeError('no request'));
    await Sentry.flush(2000);
    expect(sentEvents().map((event) => event.tags)).toEqual([{ request_id: first }, { request_id: second }, undefined]);
  });

  it('PRV-005 AC3: an id that is not a UUID is not sent', async () => {
    start();
    Sentry.captureException(new RpcError(409, 'CONFLICT', undefined, undefined, { requestId: NAME }));
    Sentry.captureException(new RpcNetworkError(false, TOKEN));
    await Sentry.flush(2000);
    expect(sentEvents().map((event) => event.tags)).toEqual([undefined, undefined]);
    expect(JSON.stringify(sentEvents())).not.toContain(TOKEN);
  });
});

async function renderRouter(routes: (root: AnyRootRoute) => AnyRoute[]) {
  const root = createRootRoute();
  const router = createRouter({
    routeTree: root.addChildren(routes(root)),
    history: createMemoryHistory({ initialEntries: ['/boom'] }),
  });
  const container = document.createElement('div');
  const reactRoot = createRoot(container, reactRootOptions());
  await act(async () => {
    reactRoot.render(createElement(RouterProvider, { router }));
  });
  await vi.waitFor(() => expect(container.textContent).not.toBe(''));
  await Sentry.flush(2000);
  await act(async () => {
    reactRoot.unmount();
  });
}

describe('PLT-006 AC1: errors swallowed by the router error boundary are reported once', () => {
  it('PLT-006 AC1: a component throwing inside the router produces exactly one event', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    start();
    function Boom(): never {
      throw new Error('render-boom');
    }
    await renderRouter((root) => [
      createRoute({ getParentRoute: () => root, path: '/boom', component: Boom }),
    ]);
    const events = sentEvents().filter((e) => JSON.stringify(e).includes('render-boom'));
    expect(events).toHaveLength(1);
  });

  it('PLT-006 AC1: a throwing loader produces exactly one event', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    start();
    await renderRouter((root) => [
      createRoute({
        getParentRoute: () => root,
        path: '/boom',
        loader: () => {
          throw new Error('loader-boom');
        },
        component: () => createElement('p', null, 'ok'),
      }),
    ]);
    const events = sentEvents().filter((e) => JSON.stringify(e).includes('loader-boom'));
    expect(events).toHaveLength(1);
  });
});

describe('PLT-006 AC5: an API answer of 500 is reported by the server only (#1612)', () => {
  const ID = '12345678-1234-4234-8234-123456789012';

  /** What the API client throws for an answer with this status, on a real call to a stubbed server. */
  async function answered(status: number, code: string): Promise<unknown> {
    vi.stubGlobal('fetch', async () => Response.json({ code }, { status, headers: { 'X-Request-ID': ID } }));
    try {
      return await api.api.config.$get().then(
        () => expect.unreachable('the call must fail'),
        (error: unknown) => error,
      );
    } finally {
      vi.unstubAllGlobals();
    }
  }
  const rejection = (reason: unknown) => window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason }));

  /** The three ways in which an error nobody caught reaches Sentry. */
  const WAYS: Record<string, (error: unknown) => void | Promise<void>> = {
    'the error screen': async (error) => {
      start();
      await renderRouter((root) => [
        createRoute({
          getParentRoute: () => root,
          path: '/boom',
          loader: () => {
            throw error;
          },
          component: () => createElement('p', null, 'ok'),
        }),
      ]);
    },
    'an unhandled rejection': (error) => {
      start();
      rejection(error);
    },
    'before Sentry started': (error) => {
      startEarlyCapture();
      rejection(error);
      start();
      flushEarlyReports();
    },
  };

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  for (const [way, fail] of Object.entries(WAYS)) {
    it(`PLT-006 AC5, AC7: a 500 from ${way} sends no report and is not counted, also when another error wraps it`, async () => {
      const error = await answered(500, 'INTERNAL_ERROR');
      expect(error).toMatchObject({ name: 'RpcError', status: 500, requestId: ID, fromServer: true });
      for (const thrown of [error, new Error('wrapped', { cause: error })]) {
        await fail(thrown);
        await Sentry.flush(2000);
        await Sentry.close();
      }
      expect(sentEvents()).toEqual([]);
      expect(localStorage.getItem(REPORT_COUNT_KEY)).toBeNull();
    });

    it(`PLT-006 AC5: another status from ${way} is reported, with its request id`, async () => {
      await fail(await answered(409, 'CONFLICT'));
      await Sentry.flush(2000);
      expect(sentEvents().map((event) => event.tags)).toEqual([{ request_id: ID }]);
    });
  }

  it('PLT-006 AC5: a good answer that the app cannot read is still reported, though the app throws it as a 500', async () => {
    start();
    // As the feature modules do, for example `sponsors-api.ts`: the server knows nothing of it.
    Sentry.captureException(new RpcError(500, 'INTERNAL_ERROR'));
    await Sentry.flush(2000);
    expect(sentEvents()).toHaveLength(1);
  });

  it('PLT-006 AC5: a 500 that did not come from our server is still reported, for a read and for a change', async () => {
    start();
    // As an error page of Cloudflare: no X-Request-ID. A change has the id the browser sent.
    vi.stubGlobal('fetch', async () => new Response('<h1>Error</h1>', { status: 500 }));
    const errors = await Promise.all(
      [api.api.config.$get(), api.api.config.$get(undefined, { init: { method: 'POST', headers: { 'X-Request-ID': ID } } })].map((call) =>
        call.then(
          () => expect.unreachable('the call must fail'),
          (error: unknown) => error,
        ),
      ),
    );
    vi.unstubAllGlobals();
    for (const error of errors) {
      Sentry.captureException(error);
      await Sentry.flush(2000);
      localStorage.clear(); // the same kind twice would be held back
    }
    expect(sentEvents().map((event) => event.tags)).toEqual([undefined, { request_id: ID }]);
  });

  it('PLT-006 AC5: an answer of 503 is still reported', async () => {
    start();
    Sentry.captureException(await answered(503, 'DB_UNAVAILABLE'));
    await Sentry.flush(2000);
    expect(sentEvents().map((event) => event.tags)).toEqual([{ request_id: ID }]);
  });
});

describe('PLT-002 AC3, PLT-006 AC1: Sentry starts after the first picture (#699)', () => {
  it('PLT-006 AC1: errors that happen before the settings arrive are sent once Sentry starts', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    startEarlyCapture();
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('early-window-error') }));
    reactRootOptions().onCaughtError(new Error('early-render-error'), {});
    expect(Sentry.getClient()).toBeUndefined(); // nothing is sent yet
    expect(initSentry({ dsn: TEST_DSN }, { transport })).toBe(true);
    flushEarlyReports();
    await Sentry.flush(2000);
    const json = JSON.stringify(sentEvents());
    expect(json).toContain('early-window-error');
    expect(json).toContain('early-render-error');
  });

  it('PLT-006 AC1: with no address from the server nothing is sent and the kept errors are dropped', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    startEarlyCapture();
    window.dispatchEvent(new ErrorEvent('error', { error: new Error('dropped-error') }));
    expect(initSentry({ dsn: null }, { transport })).toBe(false);
    dropEarlyReports();
    // a later start must not bring the dropped error back
    expect(initSentry({ dsn: TEST_DSN }, { transport })).toBe(true);
    flushEarlyReports();
    await Sentry.flush(1000);
    expect(JSON.stringify(sentEvents())).not.toContain('dropped-error');
  });
});

describe('PLT-006 AC7: a browser sends at most 3 reports a day (#1578)', () => {
  const DAY_MS = 24 * 60 * 60_000;
  const START = Date.parse('2026-12-29T08:00:00Z');
  const thrown = (name: string) => Object.assign(new Error('boom'), { name });
  /** Every one thrown at this one place, as the API client does. */
  const answer = (status: number, code: string) => new RpcError(status, code as ConstructorParameters<typeof RpcError>[1]);
  /** The browser's event for an error thrown by another site's script. */
  const scriptError = () => window.dispatchEvent(new ErrorEvent('error', { message: 'Script error.' }));

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: START });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** One page load per call: Sentry starts, the page fails, the page goes. */
  async function pageLoad(fail: () => void): Promise<void> {
    start();
    fail();
    await Sentry.flush(2000);
    await Sentry.close();
  }

  it('PLT-006 AC7: 50 reloads with the same error send 1 report, whatever its message', async () => {
    for (let i = 0; i < 50; i += 1) await pageLoad(() => Sentry.captureException(new TypeError(`no ${i}`)));
    expect(sentEvents()).toHaveLength(1);
  });

  it('PLT-006 AC7: 50 reloads with different errors send 3 reports, and 3 more after a day', async () => {
    for (let i = 0; i < 50; i += 1) await pageLoad(() => Sentry.captureException(thrown(`Failure${i}`)));
    expect(sentEvents()).toHaveLength(3);
    vi.setSystemTime(START + DAY_MS - 1);
    await pageLoad(() => Sentry.captureException(thrown('Later')));
    expect(sentEvents()).toHaveLength(3);
    vi.setSystemTime(START + DAY_MS);
    for (let i = 0; i < 5; i += 1) await pageLoad(() => Sentry.captureException(thrown(`Later${i}`)));
    expect(sentEvents()).toHaveLength(6);
  });

  it('PLT-006 AC7: a clock set back by hours keeps the count, by more than a day starts a new one', async () => {
    const send = () => pageLoad(() => Sentry.captureException(new Error('boom')));
    await send();
    vi.setSystemTime(START - DAY_MS + 1);
    await send();
    expect(sentEvents()).toHaveLength(1);
    vi.setSystemTime(START - DAY_MS);
    await send();
    expect(sentEvents()).toHaveLength(2);
  });

  it('PLT-006 AC7: "Script error." is sent once, tagged and grouped, and is one of the 3', async () => {
    start();
    for (let i = 0; i < 30; i += 1) scriptError();
    for (let i = 0; i < 30; i += 1) Sentry.captureException(thrown(`Failure${i}`));
    await Sentry.flush(2000);
    const events = sentEvents();
    expect(events).toHaveLength(3);
    // (the other events name it in their breadcrumbs, so the exception itself is read)
    const foreign = events.filter((e) => JSON.stringify(e.exception).includes('Script error.'));
    expect(foreign.map((e) => [e.tags, e.fingerprint])).toEqual([[{ cross_origin: 'yes' }, ['cross-origin-script-error']]]);
  });

  it('PLT-006 AC7: errors kept from before Sentry started are counted too', async () => {
    startEarlyCapture();
    window.dispatchEvent(new ErrorEvent('error', { message: 'Script error.' }));
    for (let i = 0; i < 5; i += 1) window.dispatchEvent(new ErrorEvent('error', { error: thrown(`Early${i}`) }));
    start();
    flushEarlyReports();
    scriptError();
    Sentry.captureException(thrown('Late'));
    await Sentry.flush(2000);
    const events = sentEvents();
    expect(events).toHaveLength(3);
    expect(events[0]!.tags).toEqual({ cross_origin: 'yes' });
  });

  it('PLT-006 AC7: failed API calls with another status or code are different errors, within the 3 (#1563)', async () => {
    start();
    for (const error of [answer(404, 'NOT_FOUND'), answer(404, 'NOT_FOUND'), answer(409, 'CONFLICT')]) Sentry.captureException(error);
    await Sentry.flush(2000);
    expect(sentEvents()).toHaveLength(2);
    for (let i = 0; i < 30; i += 1) Sentry.captureException(answer(409, `CODE_${i}`));
    await Sentry.flush(2000);
    expect(sentEvents()).toHaveLength(3);
  });

  it('PLT-006 AC7: a browser that has no storage, refuses it or keeps nothing sends nothing', async () => {
    const send = () => pageLoad(() => Sentry.captureException(new Error('boom')));
    vi.stubGlobal('localStorage', undefined);
    await send();
    vi.unstubAllGlobals();
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    await send();
    setItem.mockImplementation(() => {});
    await send();
    expect(sentEvents()).toHaveLength(0);
    setItem.mockRestore();
    await send();
    expect(sentEvents()).toHaveLength(1);
  });

  it('PLT-006 AC7: a damaged count is replaced and counts as a day used up', async () => {
    for (const damaged of ['{', '{}', '[["x",1]]', '[[1]]']) {
      localStorage.setItem(REPORT_COUNT_KEY, damaged);
      vi.setSystemTime(START);
      await pageLoad(() => Sentry.captureException(new Error('boom')));
      expect(sentEvents()).toHaveLength(0);
      vi.setSystemTime(START + DAY_MS);
      await pageLoad(() => Sentry.captureException(new Error('boom')));
      expect(sentEvents()).toHaveLength(1);
      bodies = [];
    }
  });

  it('PLT-006 AC7: the count holds times and hashes only', async () => {
    await pageLoad(() => {
      Sentry.captureException(new Error(NAME));
      Sentry.captureException(Object.assign(new Error('x'), { name: NAME }));
    });
    expect(sentEvents()).toHaveLength(2);
    expect(localStorage.length).toBe(1);
    expect(localStorage.getItem(REPORT_COUNT_KEY)).toMatch(/^\[\[\d+,\d+\],\[\d+,\d+\]\]$/);
  });
});

describe('PLT-006 AC1: errors inside the Turnstile script (#1548)', () => {
  it('PLT-006 AC1: #1548 the report has the message and the file, and 30 of them, from a first try or a later one, send 1', async () => {
    start();
    for (let i = 0; i < 30; i += 1) {
      const url = `https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit${i % 2 ? '&try=2' : ''}`;
      const error = Object.assign(new Error('[Cloudflare Turnstile] Unable to find a container.'), { name: 'TurnstileError' });
      error.stack = `TurnstileError: ${error.message}\n    at render (${url}:1:2345)`;
      window.dispatchEvent(new ErrorEvent('error', { message: `Uncaught ${error.message}`, filename: url, lineno: 1, colno: 2345, error }));
    }
    await Sentry.flush(2000);
    const events = sentEvents();
    expect(events).toHaveLength(1);
    for (const event of events) {
      const sent = JSON.stringify(event.exception);
      expect(sent).toContain('Unable to find a container.');
      expect(sent).toContain('/turnstile/v0/api.js');
      expect(event.tags).toBeUndefined();
    }
  });

  it('PLT-006 AC1: #1548 the file stays readable when the browser names the address Cloudflare redirects to', () => {
    expect(scrubUrl('https://challenges.cloudflare.com/turnstile/v0/g/17ee31ac63b7/api.js')).toBe('/turnstile/v0/g/17ee31ac63b7/api.js');
  });
});

describe('PLT-006 AC3: browser reports carry the running version (#1545)', () => {
  /** A made-up commit SHA with ten digits in a row. */
  const RELEASE = 'abcdef1234567890abcdefabcdefabcdefabcdef';

  async function releaseSent(release?: string | null): Promise<unknown> {
    bodies = [];
    localStorage.clear();
    expect(initSentry({ dsn: TEST_DSN, release }, { transport })).toBe(true);
    Sentry.captureException(new Error('boom'));
    await Sentry.flush(500);
    const events = sentEvents();
    expect(events).toHaveLength(1);
    await Sentry.close();
    return events[0]!.release;
  }

  it('PLT-006 AC3: the full commit SHA arrives unchanged', async () => {
    expect(await releaseSent(RELEASE)).toBe(RELEASE);
  });

  it('PLT-006 AC3: without a version, or with one that is not a commit SHA, the report has no release', async () => {
    expect(await releaseSent(null)).toBeUndefined();
    expect(await releaseSent('latest')).toBeUndefined();
  });
});
