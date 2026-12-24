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
import { RpcError, RpcNetworkError } from './rpc';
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
    expect(options.tracesSampleRate).toBe(0);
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

describe('PLT-006 AC1: errors swallowed by the router error boundary are reported once', () => {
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

describe('PLT-006 AC1: a repeating browser error cannot use up the Sentry quota (#1541)', () => {
  const thrown = (name: string) => Object.assign(new Error('boom'), { name });
  /** The browser's event for an error thrown by another site's script. */
  const scriptError = () => window.dispatchEvent(new ErrorEvent('error', { message: 'Script error.' }));

  it('PLT-006 AC1: 30 different errors in one page load send 10 reports', async () => {
    start();
    for (let i = 0; i < 30; i += 1) Sentry.captureException(thrown(`Failure${i}`));
    await Sentry.flush(2000);
    expect(sentEvents()).toHaveLength(10);
  });

  it('PLT-006 AC1: 30 errors of one class thrown at one place send 2 reports, whatever their messages', async () => {
    start();
    for (let i = 0; i < 30; i += 1) Sentry.captureException(new TypeError(i < 15 ? 'same' : `no ${i}`));
    await Sentry.flush(2000);
    expect(sentEvents()).toHaveLength(2);
  });

  it('PLT-006 AC1: a "Script error." report is sent, tagged and grouped, and leaves our own errors their places', async () => {
    start();
    for (let i = 0; i < 30; i += 1) scriptError();
    for (let i = 0; i < 30; i += 1) Sentry.captureException(thrown(`Failure${i}`));
    await Sentry.flush(2000);
    const events = sentEvents();
    // (the other events name it in their breadcrumbs, so the exception itself is read)
    const foreign = events.filter((e) => JSON.stringify(e.exception).includes('Script error.'));
    expect(foreign).toHaveLength(2);
    for (const event of foreign) {
      expect(event.tags).toEqual({ cross_origin: 'yes' });
      expect(event.fingerprint).toEqual(['cross-origin-script-error']);
    }
    expect(events).toHaveLength(12);
  });

  it('PLT-006 AC1: a "Script error." after our limit is used up is still sent, and one kept from before Sentry started is tagged too', async () => {
    startEarlyCapture();
    window.dispatchEvent(new ErrorEvent('error', { message: 'Script error.' }));
    start();
    for (let i = 0; i < 30; i += 1) Sentry.captureException(thrown(`Failure${i}`));
    flushEarlyReports();
    scriptError();
    await Sentry.flush(2000);
    const tagged = sentEvents().filter((e) => (e.tags as { cross_origin?: string } | undefined)?.cross_origin === 'yes');
    expect(tagged).toHaveLength(2);
    expect(sentEvents()).toHaveLength(12);
  });
});

describe('PLT-006 AC1: errors inside the Turnstile script (#1548)', () => {
  it('PLT-006 AC1: #1548 the report has the message and the file, and 30 of them, from a first try or a later one, send 2', async () => {
    start();
    for (let i = 0; i < 30; i += 1) {
      const url = `https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit${i % 2 ? '&try=2' : ''}`;
      const error = Object.assign(new Error('[Cloudflare Turnstile] Unable to find a container.'), { name: 'TurnstileError' });
      error.stack = `TurnstileError: ${error.message}\n    at render (${url}:1:2345)`;
      window.dispatchEvent(new ErrorEvent('error', { message: `Uncaught ${error.message}`, filename: url, lineno: 1, colno: 2345, error }));
    }
    await Sentry.flush(2000);
    const events = sentEvents();
    expect(events).toHaveLength(2);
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

describe('PLT-006 AC1: API failures are counted by their status and code (#1563)', () => {
  /** Every one thrown at this one place, as the API client does. */
  const answer = (status: number, code: string) => new RpcError(status, code as ConstructorParameters<typeof RpcError>[1]);
  const send = async (errors: RpcError[]) => {
    start();
    for (const error of errors) Sentry.captureException(error);
    await Sentry.flush(2000);
    return sentEvents().length;
  };

  it('PLT-006 AC1: two answers with a different status or code are each reported, after another kind used its 2', async () => {
    const notFound = () => answer(404, 'NOT_FOUND');
    expect(await send([notFound(), notFound(), notFound(), answer(500, 'INTERNAL_ERROR'), answer(500, 'DB_UNAVAILABLE')])).toBe(4);
  });

  it('PLT-006 AC1: 30 answers with the same status and code send 2', async () => {
    expect(await send(Array.from({ length: 30 }, () => answer(500, 'INTERNAL_ERROR')))).toBe(2);
  });

  it('PLT-006 AC1: 30 different answers in one page load send at most 10', async () => {
    expect(await send(Array.from({ length: 30 }, (_, i) => answer(500, `CODE_${i}`)))).toBe(10);
  });
});

describe('PLT-006 AC3: browser reports carry the running version (#1545)', () => {
  /** A made-up commit SHA with ten digits in a row. */
  const RELEASE = 'abcdef1234567890abcdefabcdefabcdefabcdef';

  async function releaseSent(release?: string | null): Promise<unknown> {
    bodies = [];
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
