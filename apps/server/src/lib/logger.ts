import type { MiddlewareHandler } from 'hono';
import { redact, redactObject } from './redact.js';
import { errorClass, errorCode, ownPosition, PublicAnswerError } from './error-info.js';
import { currentRayId, currentRequestId, rayIdFrom, requestIdFrom, withRequestId } from './request-id.js';
import type { ErrorReporter } from './errors.js';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type LogSink = (line: string) => void;

export interface Logger {
  debug(message: string, fields?: Record<string, unknown>): void;
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
  log(level: LogLevel, fields: Record<string, unknown>): void;
}

const defaultSink: LogSink = (line) => {
  process.stdout.write(`${line}\n`);
};

/**
 * Create a structured JSON logger that redacts all logged messages and object
 * fields before writing each entry to the sink. A line written while a request is
 * handled carries that request's id (#1540) and Cloudflare's Ray ID (#1582), both outside the redaction: its phone rule
 * would garble a Ray ID with a long run of digits.
 */
export function createLogger(sink: LogSink = defaultSink): Logger {
  function log(level: LogLevel, fields: Record<string, unknown>): void {
    const safeFields = redactObject(fields);
    const requestId = currentRequestId();
    const rayId = currentRayId();
    const entry = {
      ...(requestId ? { requestId } : {}),
      ...(rayId ? { rayId } : {}),
      ...safeFields,
      ts: new Date().toISOString(),
      level,
    };
    sink(JSON.stringify(entry));
  }

  return {
    debug(message, fields) {
      log('debug', { ...(fields ?? {}), msg: redact(message) });
    },
    info(message, fields) {
      log('info', { ...(fields ?? {}), msg: redact(message) });
    },
    warn(message, fields) {
      log('warn', { ...(fields ?? {}), msg: redact(message) });
    },
    error(message, fields) {
      log('error', { ...(fields ?? {}), msg: redact(message) });
    },
    log,
  };
}

/** From this many milliseconds a good read is worth a log line too (#1537). */
export const SLOW_REQUEST_MS = 1000;

/** The links in the sign-in emails: opening one is a `GET` that changes the account, and a refusal is a redirect. */
const EMAILED_LINK_RE = /^\/api\/auth\/(?:verify-email$|reset-password\/)/;

/**
 * Hono request-logging middleware that emits only safe metadata (`ts`, `level`,
 * `method`, redacted `path` without query string, `status`, `durationMs`,
 * `requestId`, `rayId`) and omits query strings, cookies, and bodies. One line per change, per answer of 400 or more
 * and per request of `SLOW_REQUEST_MS` or more; a good and faster `GET` or `HEAD` writes none, except the links in
 * the sign-in emails (#1537).
 *
 * It also gives the request its id (`lib/request-id.ts`, #1540), so it must be the first middleware: the same id is on
 * every line about the request and in the answer's `X-Request-ID` header.
 */
export function requestLogger(logger: Logger = createLogger()): MiddlewareHandler {
  return (c, next) => {
    const requestId = requestIdFrom(c.req.header('x-request-id'));
    const rayId = rayIdFrom(c.req.header('cf-ray'));
    const handle = async () => {
      const start = performance.now();
      try {
        await next();
      } finally {
        const durationMs = Math.round((performance.now() - start) * 100) / 100;
        // Not `c.header()`: after the answer exists it makes Hono move the body into a new Response (#1174).
        if (c.finalized) c.res.headers.set('X-Request-ID', requestId);
        const status = c.res?.status ?? 500;
        const level: LogLevel = status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info';
        const pathWithoutQuery = c.req.path.split(/[?#]/, 1)[0] ?? '/';
        const path = redact(pathWithoutQuery);
        // Good, fast reads are about 97 % of all requests and would push everything else out of the log within minutes.
        const routineRead =
          (c.req.method === 'GET' || c.req.method === 'HEAD') &&
          status < 400 &&
          durationMs < SLOW_REQUEST_MS &&
          !EMAILED_LINK_RE.test(pathWithoutQuery);

        if (!routineRead) {
          logger.log(level, { method: c.req.method, path, status, durationMs });
        }
      }
    };
    return withRequestId(requestId, handle, rayId);
  };
}

/**
 * The log reporter (PLT-006 item 1): the app's default, and in `index.ts` it runs next to the Sentry
 * reporter (`lib/sentry.ts`, #124) when `SENTRY_DSN` is set. One `error` log line per unexpected error with
 * the error's class name, for a database error its SQLSTATE code, the first place in our own code its stack names (`at`,
 * #1540); for a public answer that fails its schema the issue codes and paths; the method and the path without
 * its query string. Never the message, which can hold names or the connection string.
 */
export function createLogReporter(logger: Logger): ErrorReporter {
  return (err, c) => {
    const code = errorCode(err);
    const at = ownPosition(err);
    logger.error('unexpected error', {
      error: errorClass(err),
      ...(code ? { code } : {}),
      ...(err instanceof PublicAnswerError ? { issues: err.issues } : {}),
      ...(at ? { at } : {}),
      method: c.req.method,
      path: redact(c.req.path.split(/[?#]/, 1)[0] ?? '/'),
    });
  };
}
