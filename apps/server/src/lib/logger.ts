import type { MiddlewareHandler } from 'hono';
import { redact, redactObject } from './redact.js';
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
 * fields before writing each entry to the sink.
 */
export function createLogger(sink: LogSink = defaultSink): Logger {
  function log(level: LogLevel, fields: Record<string, unknown>): void {
    const safeFields = redactObject(fields);
    const entry = {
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

/**
 * Hono request-logging middleware that emits only safe metadata (`ts`, `level`,
 * `method`, redacted `path` without query string, `status`, `durationMs`,
 * `requestId`) and omits query strings, cookies, and bodies.
 */
export function requestLogger(logger: Logger = createLogger()): MiddlewareHandler {
  return async (c, next) => {
    const start = performance.now();
    const rawRequestId = c.req.header('x-request-id')?.trim();
    const requestId =
      rawRequestId && rawRequestId.length > 0
        ? redact(rawRequestId)
        : globalThis.crypto.randomUUID();

    try {
      await next();
    } finally {
      const durationMs = Math.round((performance.now() - start) * 100) / 100;
      const status = c.res?.status ?? 500;
      const level: LogLevel = status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info';
      const pathWithoutQuery = c.req.path.split(/[?#]/, 1)[0] ?? '/';
      const path = redact(pathWithoutQuery);
      // Monitors probe /health often: a successful probe is not worth a log line (failures are).
      const quietProbe = path === '/health' && status < 400;

      if (!quietProbe) {
        logger.log(level, {
          method: c.req.method,
          path,
          status,
          durationMs,
          requestId,
        });
      }
    }
  };
}

/**
 * The log reporter (PLT-006 item 1): the app's default, and in `index.ts` it runs next to the Sentry
 * reporter (`lib/sentry.ts`, #124) when `SENTRY_DSN` is set. One `error` log line per unexpected error with
 * the error's class name and, for a database error, its SQLSTATE code; the method and the path without
 * its query string. Never the message, which can hold names or the connection string.
 */
export function createLogReporter(logger: Logger): ErrorReporter {
  return (err, c) => {
    // Drizzle wraps the driver's error: the SQLSTATE is on the error or on its cause.
    const own = (err as { code?: unknown } | null)?.code;
    const sqlState = typeof own === 'string' ? own : (err as { cause?: { code?: unknown } } | null)?.cause?.code;
    logger.error('unexpected error', {
      error: err instanceof Error ? err.name : typeof err,
      ...(typeof sqlState === 'string' ? { code: sqlState } : {}),
      method: c.req.method,
      path: redact(c.req.path.split(/[?#]/, 1)[0] ?? '/'),
    });
  };
}
