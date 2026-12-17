import type { MiddlewareHandler } from 'hono';
import { redact, redactObject } from './redact.js';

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
