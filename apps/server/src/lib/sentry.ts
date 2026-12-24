import type { Context } from 'hono';
import { routePath } from 'hono/route';
import {
  Scope,
  createStackParser,
  createTransport,
  linkedErrorsIntegration,
  type Breadcrumb,
  type ErrorEvent,
  type StackFrame,
  type Transport,
  type BaseTransportOptions,
} from '@sentry/core';
import { ServerRuntimeClient, nodeStackLineParser } from '@sentry/core/server';
import type { CrashOrigin } from './crash.js';
import { errorClass, errorCode, PublicAnswerError, safeError, stackPositions } from './error-info.js';
import { classifyDbError, REPORT_ROUTE, type ErrorReporter } from './errors.js';
import type { Logger } from './logger.js';
import { redact } from './redact.js';
import { releaseOf } from './release.js';
import { currentRayId, currentRequestId, rayIdFrom } from './request-id.js';
import { createReportLimit, OUTAGE_KIND } from './sentry-limit.js';

/**
 * Server-side Sentry (PLT-006 item 1, server half; PRV-005 item 3).
 *
 * Off unless `SENTRY_DSN` is set: with no address nothing is created and nothing is sent. The client is
 * built from `@sentry/core` alone (`ServerRuntimeClient`, no `@sentry/node`), so no OpenTelemetry, module
 * hooks, HTTP instrumentation, process handlers, console capture, context lines or local variables run:
 * the only events are the unexpected errors and database outages that `reportFailure` (`lib/errors.ts`) passes on and
 * the error that ends the process (`lib/crash.ts`, #1539), sent with Node's own `fetch`.
 *
 * Sentry never gets the error itself, only a copy without its message (`safeError`, #1539), and every event
 * passes `scrubServerEvent`, which builds the outgoing event from an allow-list of fields.
 * The error's message is never sent (like the log reporter): a database error quotes the values that
 * failed, and a name in free prose cannot be recognised. Only its class name, its SQLSTATE code and the
 * stack frames' file, function and line go out, for a public answer that fails its schema the issue
 * codes and field paths, with the request's method and its path without a query
 * string (token paths masked by `redact`) and the request's id and Cloudflare's Ray ID, the ones its log lines
 * carry (#1540, #1582).
 */

const REDACTED = '[redacted]';
/** A path segment as long as a personal token (32 hex) or longer: masked wherever it appears. */
const OPAQUE_SEGMENT_RE = /^[A-Za-z0-9_-]{20,}$/;
/** Record ids are UUIDs: they name no one and help find the failing record, so they stay. */
const UUID_SEGMENT_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Tags the reporter sets; anything else on an event is dropped. */
const ALLOWED_TAGS = new Set(['method', 'path', 'code', 'origin', 'issues', 'request_id', 'ray_id']);

/** A request path for an error report: no query string or fragment, no tokens, emails or phone numbers. */
export function scrubPath(path: string): string {
  const bare = path.split(/[?#]/, 1)[0] ?? '/';
  // Opaque segments first: the phone rule would otherwise cut a token with a run of digits apart.
  const masked = bare
    .split('/')
    .map((segment) => (OPAQUE_SEGMENT_RE.test(segment) && !UUID_SEGMENT_RE.test(segment) ? REDACTED : segment))
    .join('/');
  return redact(masked);
}

/**
 * File names are paths inside the image: no query string, opaque segments masked. `redact` is not run on
 * them, as its phone rule would garble a path with a long run of digits.
 */
function scrubFile(file: string): string {
  const bare = file.replace(/^file:\/\//, '').split(/[?#]/, 1)[0] ?? '';
  return bare
    .split('/')
    .map((segment) => (OPAQUE_SEGMENT_RE.test(segment) && !UUID_SEGMENT_RE.test(segment) ? REDACTED : segment))
    .join('/');
}

/** The path of a request URL, or nothing when it cannot be read (the event is still sent). */
function scrubRequestUrl(url: string): string | undefined {
  try {
    return scrubPath(new URL(url, 'http://server').pathname);
  } catch {
    return undefined;
  }
}

function scrubFrames(frames: StackFrame[]): StackFrame[] {
  // Context lines, local variables and frame vars are never copied.
  return frames.map((frame) => ({
    ...(frame.filename ? { filename: scrubFile(frame.filename) } : {}),
    ...(frame.abs_path ? { abs_path: scrubFile(frame.abs_path) } : {}),
    ...(frame.module ? { module: redact(frame.module) } : {}),
    ...(frame.function ? { function: redact(frame.function) } : {}),
    ...(frame.lineno !== undefined ? { lineno: frame.lineno } : {}),
    ...(frame.colno !== undefined ? { colno: frame.colno } : {}),
    ...(frame.in_app !== undefined ? { in_app: frame.in_app } : {}),
  }));
}

/**
 * `beforeSend` for the server: the outgoing event holds only allowed fields, so names, tokens, keys, the
 * PIN, emails, phone numbers, query strings, cookies, headers, request bodies, the user, extras, the
 * host name and breadcrumbs cannot pass through, whatever an integration or a later SDK adds.
 */
export function scrubServerEvent(event: ErrorEvent): ErrorEvent {
  const out: ErrorEvent = { type: undefined };

  if (event.event_id) out.event_id = event.event_id;
  if (event.timestamp !== undefined) out.timestamp = event.timestamp;
  if (event.platform) out.platform = event.platform;
  if (event.level) out.level = event.level;
  // A commit SHA or nothing, never masked: `redact` would take a run of digits in it for a phone number.
  const release = releaseOf(event.release);
  if (release) out.release = release;
  if (event.environment) out.environment = redact(event.environment);
  if (event.sdk) out.sdk = { name: event.sdk.name, version: event.sdk.version };

  if (event.request) {
    const url = event.request.url ? scrubRequestUrl(event.request.url) : undefined;
    out.request = {
      ...(event.request.method ? { method: event.request.method } : {}),
      ...(url ? { url } : {}),
    };
  }

  // Set by the reporter from the route's pattern and issue codes only.
  if (event.fingerprint) out.fingerprint = event.fingerprint.map((part) => redact(part));

  if (event.tags) {
    const tags: Record<string, string> = {};
    for (const [key, value] of Object.entries(event.tags)) {
      if (!ALLOWED_TAGS.has(key) || typeof value !== 'string') continue;
      if (key === 'ray_id') {
        // A Ray ID or nothing, never masked, like the release above.
        const rayId = rayIdFrom(value);
        if (rayId) tags[key] = rayId;
      } else {
        tags[key] = key === 'path' ? scrubPath(value) : redact(value);
      }
    }
    out.tags = tags;
  }

  if (event.exception?.values) {
    out.exception = {
      values: event.exception.values.map((value) => ({
        // The class name only; never `value` (the message).
        ...(value.type ? { type: redact(value.type) } : {}),
        ...(value.mechanism ? { mechanism: { type: value.mechanism.type, handled: value.mechanism.handled } } : {}),
        ...(value.stacktrace?.frames ? { stacktrace: { frames: scrubFrames(value.stacktrace.frames) } } : {}),
      })),
    };
  }

  if (event.contexts) {
    const { trace, runtime, os } = event.contexts;
    out.contexts = {
      ...(trace ? { trace: { trace_id: trace.trace_id, span_id: trace.span_id } } : {}),
      ...(runtime ? { runtime: { name: runtime.name, version: runtime.version } } : {}),
      ...(os ? { os: { name: os.name, version: os.version } } : {}),
    } as ErrorEvent['contexts'];
  }

  return out;
}

/** The server sends no breadcrumbs: they would carry log text, outgoing URLs and SQL. */
export function dropBreadcrumb(_crumb: Breadcrumb): null {
  return null;
}

export interface SentryReporterOptions {
  dsn?: string | null;
  environment?: string;
  /** The running version (`releaseOf`); none in development. */
  release?: string | null;
  /** Says when the report count is broken, and how many reports were held back. */
  logger: Logger;
  /** The file of the report count (`REPORT_COUNT_FILE`); a test gives its own. */
  countFile: string;
  /** Test seam: replace the network transport. */
  transport?: (options: BaseTransportOptions) => Transport;
  /** Test seam: the clock of the report limit. */
  now?: () => number;
}

export interface SentryReporter {
  report: ErrorReporter;
  /** The database is away or too busy: at most one report a minute, all routes and codes as one Sentry issue (item 5). */
  reportOutage: ErrorReporter;
  /** The error that ends the process: its class, code, stack, which way it escaped and, when it is known, the request's ids. */
  reportCrash(err: unknown, origin: CrashOrigin): void;
  /** Send what is queued (tests and shutdown). */
  flush(timeoutMs?: number): Promise<boolean>;
}

/** The route's pattern, not the path; behind a `/*` the name the router gave it. */
function routeOf(c: Context): string {
  const named: unknown = c.get(REPORT_ROUTE);
  return typeof named === 'string' ? named : routePath(c);
}

/** The ids of the request being handled, as tags; none outside a request. */
function requestIdTags(): Record<string, string> {
  const requestId = currentRequestId();
  const rayId = currentRayId();
  return { ...(requestId ? { request_id: requestId } : {}), ...(rayId ? { ray_id: rayId } : {}) };
}

/** Send envelopes with Node's `fetch`; a failed send is dropped (the log line is the record). */
function makeFetchTransport(options: BaseTransportOptions): Transport {
  return createTransport(options, async (request) => {
    const res = await fetch(options.url, { method: 'POST', body: request.body as RequestInit['body'], signal: AbortSignal.timeout(5000) });
    return {
      statusCode: res.status,
      headers: {
        'x-sentry-rate-limits': res.headers.get('x-sentry-rate-limits'),
        'retry-after': res.headers.get('retry-after'),
      },
    };
  });
}

/**
 * Build the Sentry reporter, or `null` when `dsn` is empty (Sentry stays completely off). The DSN comes
 * from the server's `.env` (`SENTRY_DSN`, the same address the web app gets from `GET /api/config`).
 */
export function createSentryReporter(options: SentryReporterOptions): SentryReporter | null {
  const dsn = options.dsn?.trim();
  if (!dsn) {
    return null;
  }
  const client = new ServerRuntimeClient({
    dsn,
    environment: options.environment,
    release: options.release ?? undefined,
    // Collect nothing by default (v11 replaces sendDefaultPii with dataCollection).
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      queues: false,
    },
    integrations: [linkedErrorsIntegration()],
    stackParser: createStackParser(nodeStackLineParser()),
    transport: options.transport ?? makeFetchTransport,
    // Errors only (item 7): no tracesSampleRate, as setting it at all (even 0) turns span handling on.
    sendClientReports: false,
    platform: 'node',
    runtime: { name: 'node', version: process.version },
    beforeSend: (event) => scrubServerEvent(event),
    beforeBreadcrumb: dropBreadcrumb,
  });
  client.init();
  // The log reporter has its own call, so every failure is still logged.
  const mayReport = createReportLimit({ file: options.countFile, logger: options.logger, now: options.now });

  function requestScope(c: Context, code: string | undefined): Scope {
    const scope = new Scope();
    scope.setClient(client);
    scope.setTags({
      method: c.req.method,
      path: scrubPath(c.req.path),
      ...(code ? { code } : {}),
      ...requestIdTags(),
    });
    return scope;
  }

  return {
    report(err: unknown, c: Context) {
      const code = errorCode(err);
      const kind = errorClass(err);
      // The route's pattern, not the path: a tournament's or record's id (or junk sent in its place) does not
      // make another kind of failure.
      if (!mayReport(`${kind}|${code ?? ''}|${routeOf(c)}`)) return;
      const scope = requestScope(c, code);
      if (err instanceof PublicAnswerError) {
        // Sentry takes tags of up to 200 characters.
        const issues = err.issues.map((issue) => `${issue.code} ${issue.path}`.trim()).join(', ').slice(0, 200);
        scope.setTag('issues', issues);
        // All of them are thrown from one line, so Sentry would group different faults together by the stack.
        scope.setFingerprint(['PublicAnswerError', routeOf(c), issues]);
      }
      scope.captureException(safeError(err));
    },
    reportOutage(err: unknown, c: Context) {
      if (!mayReport(OUTAGE_KIND)) return;
      const scope = requestScope(c, classifyDbError(err)?.code);
      // One issue, whatever the class, the code and the place.
      scope.setFingerprint(['database-outage']);
      scope.captureException(safeError(err));
    },
    reportCrash(err: unknown, origin: CrashOrigin) {
      // Counted in the file before it is sent, so a server that crashes again and again stops sending (#1578).
      if (!mayReport(`crash|${errorClass(err)}|${errorCode(err) ?? ''}|${stackPositions(err, 1)[0] ?? ''}`, true)) return;
      const scope = new Scope();
      scope.setClient(client);
      scope.setLevel('fatal');
      const code = errorCode(err);
      scope.setTags({ origin, ...(code ? { code } : {}), ...requestIdTags() });
      scope.captureException(safeError(err), { mechanism: { type: origin, handled: false } });
    },
    async flush(timeoutMs = 2000) {
      return client.flush(timeoutMs);
    },
  };
}

/** Report through every reporter given; one that throws does not stop the others. */
export function combineReporters(...reporters: Array<ErrorReporter | null | undefined>): ErrorReporter {
  const active = reporters.filter((r): r is ErrorReporter => typeof r === 'function');
  return (err, c) => {
    for (const reporter of active) {
      try {
        reporter(err, c);
      } catch {
        // A failing reporter must not stop the next one.
      }
    }
  };
}
