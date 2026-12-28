import type { Context, Env, Hono, Schema } from 'hono';
import { ZodError } from 'zod';
import type { Logger } from './logger.js';

/**
 * Catalogue of machine-readable error codes returned by the API (PLT-001, I18N-001).
 * The server never returns user-facing prose; the SPA maps these codes to Slovak copy.
 */
export const ERROR_CODES = {
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  BAD_REQUEST: 'BAD_REQUEST',
  UNAUTHORIZED: 'UNAUTHORIZED',
  INVALID_PIN: 'INVALID_PIN',
  PIN_VERSION_MISMATCH: 'PIN_VERSION_MISMATCH',
  /** ADM-004 item 9: the tournament has no referee PIN yet, so there is nothing to show. */
  PIN_NOT_SET: 'PIN_NOT_SET',
  /** ADM-004 item 9: a PIN is set but its stored copy cannot be read (older than the copy, or the key changed). */
  PIN_COPY_UNAVAILABLE: 'PIN_COPY_UNAVAILABLE',
  /** REG-007 item 14: the player's link works, but its stored copy is missing or cannot be read, so it cannot be shown. */
  LINK_COPY_UNAVAILABLE: 'LINK_COPY_UNAVAILABLE',
  FORBIDDEN: 'FORBIDDEN',
  /** ADM-009 item 2: the organiser account waits for a platform admin's approval. */
  ACCOUNT_PENDING: 'ACCOUNT_PENDING',
  /** ADM-009 item 7: a platform admin rejected the organiser account. */
  ACCOUNT_REJECTED: 'ACCOUNT_REJECTED',
  REGISTRATION_CLOSED: 'REGISTRATION_CLOSED',
  TURNSTILE_FAILED: 'TURNSTILE_FAILED',
  TURNSTILE_UNAVAILABLE: 'TURNSTILE_UNAVAILABLE',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  REQUEST_IN_PROGRESS: 'REQUEST_IN_PROGRESS',
  REGISTRATION_FULL: 'REGISTRATION_FULL',
  /** REG-008 item 2: the nickname equals another player's nickname or real name in the tournament; never says whose. */
  NICKNAME_TAKEN: 'NICKNAME_TAKEN',
  MATCH_ALREADY_LIVE: 'MATCH_ALREADY_LIVE',
  MATCH_LOCKED: 'MATCH_LOCKED',
  STALE_VERSION: 'STALE_VERSION',
  INVALID_STATE: 'INVALID_STATE',
  /**
   * A result change that needs later matches reset or replayed (BRK-005 item 3, #429 not built yet): not the stage-over
   * refusal. The knock-on preview (SCO-012 item 3) lists those matches.
   */
  CORRECTION_WINNER_BLOCKED: 'CORRECTION_WINNER_BLOCKED',
  /** A result change that alters who advances, sent without `confirm` (SCO-012 item 3, ADM-006 item 2): preview it first. */
  KNOCK_ON_CONFIRM_REQUIRED: 'KNOCK_ON_CONFIRM_REQUIRED',
  NOTHING_TO_UNDO: 'NOTHING_TO_UNDO',
  ORDER_UNKNOWN: 'ORDER_UNKNOWN',
  RATE_LIMITED: 'RATE_LIMITED',
  SERVER_BUSY: 'SERVER_BUSY',
  /** ADM-015 item 2: a diploma file that is not PNG, JPEG or PDF, not A4 portrait, empty or over 10 MB. */
  DIPLOMA_FILE_INVALID: 'DIPLOMA_FILE_INVALID',
  /** ADM-015 item 4: Gemini found no slot for the name, or its answer failed validation (422). */
  DIPLOMA_SLOT_NOT_FOUND: 'DIPLOMA_SLOT_NOT_FOUND',
  /** ADM-015 item 4: Gemini timed out, failed or is not configured (503). */
  DIPLOMA_ANALYSIS_UNAVAILABLE: 'DIPLOMA_ANALYSIS_UNAVAILABLE',
  /** SPN-002 item 6: the tournament already has the most sponsors it can have (409). */
  SPONSOR_LIMIT_REACHED: 'SPONSOR_LIMIT_REACHED',
  /** SPN-003 item 3: a logo that is not PNG, JPEG or WebP, does not decode, is empty or over 2 MB. */
  SPONSOR_LOGO_INVALID: 'SPONSOR_LOGO_INVALID',
  /** SPN-003 item 6: the server has no file storage, or it failed (503). */
  SPONSOR_LOGO_UNAVAILABLE: 'SPONSOR_LOGO_UNAVAILABLE',
  /** ADM-023 item 3: an import while a match is being played (409). */
  MATCH_IN_PROGRESS: 'MATCH_IN_PROGRESS',
  /** ADM-023 item 3: an import while another export, import or migration runs (409). */
  SYSTEM_BUSY: 'SYSTEM_BUSY',
  /** ADM-023 item 5: the file is not a copy of this app's database, or it is damaged (400). */
  BACKUP_INVALID: 'BACKUP_INVALID',
  /** ADM-023 item 5: the file is over 50 MB (400). */
  BACKUP_TOO_LARGE: 'BACKUP_TOO_LARGE',
  /** ADM-023 item 5: the copy was made by a newer version of the app (409). */
  BACKUP_NEWER_VERSION: 'BACKUP_NEWER_VERSION',
  /**
   * PLT-017 item 2: the database cannot be reached or refuses writes because it is read-only (it moved). The spelling
   * is the spec's. The web client resends a 503 with the same request id.
   */
  DB_UNAVAILABLE: 'DB_UNAVAILABLE',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export type ErrorHttpStatus = 400 | 401 | 403 | 404 | 409 | 422 | 429 | 500 | 503;

export type ErrorResponse = {
  code: ErrorCode;
  field?: string;
};

/**
 * Typed domain/HTTP error carrying a status code, a machine-readable error code,
 * and an optional failing field name (never user input or prose).
 */
export class AppError extends Error {
  readonly status: ErrorHttpStatus;
  readonly code: ErrorCode;
  readonly field?: string;

  constructor(status: ErrorHttpStatus, code: ErrorCode, field?: string) {
    super(code);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    if (field !== undefined && field !== '') {
      this.field = field;
    }
  }
}

/** SQLSTATEs outside class 08 that mean the database went away or is a standby (PLT-017 item 2). */
const DB_UNAVAILABLE_SQLSTATES = new Set(['57P01', '57P02', '57P03', '53300', '25006']);

/** Node socket errors of a database that cannot be reached at all. */
const DB_UNREACHABLE_NODE_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
]);

/**
 * node-postgres raises these without any code: a connect that timed out ("Connection terminated due to connection
 * timeout"), a connection that ended under a query, and a client already broken or closed.
 */
const PG_UNREACHABLE_MESSAGES = [
  'Connection terminated',
  'Client has encountered a connection error and is not queryable',
  'Client was closed and is not queryable',
];

/** pg-pool's answer when every client stayed busy for the connect timeout: the pool is full, not the database gone. */
const PG_POOL_FULL_MESSAGE = 'timeout exceeded when trying to connect';

/**
 * What a database error means for the answer (PLT-017 item 2), looking through `cause` as Drizzle wraps errors:
 * - `unavailable`: the database cannot be reached or refused a write because it is read-only: SQLSTATE class 08,
 *   57P01, 57P02, 57P03, 53300 or 25006, a socket error, or node-postgres's own connect timeout or ended connection;
 * - `busy`: the statement ran past `statement_timeout` (57014) or no pool client came free in time; nothing was
 *   written, so it is retryable;
 * - `undefined`: anything else, which stays what it was.
 */
export function classifyDbError(err: unknown): { kind: 'unavailable' | 'busy'; code: string } | undefined {
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current !== null && typeof current === 'object'; depth += 1) {
    const { code, message, cause } = current as { code?: unknown; message?: unknown; cause?: unknown };
    if (typeof code === 'string') {
      if (/^08[0-9A-Z]{3}$/.test(code) || DB_UNAVAILABLE_SQLSTATES.has(code) || DB_UNREACHABLE_NODE_CODES.has(code)) {
        return { kind: 'unavailable', code };
      }
      if (code === '57014') return { kind: 'busy', code };
    }
    if (typeof message === 'string') {
      if (PG_UNREACHABLE_MESSAGES.some((m) => message.startsWith(m))) return { kind: 'unavailable', code: 'connection_lost' };
      if (message.startsWith(PG_POOL_FULL_MESSAGE)) return { kind: 'busy', code: 'pool_full' };
    }
    current = cause;
  }
  return undefined;
}

/** PLT-017 item 2: true when the error means the database cannot be reached or is read-only. */
export function isDbUnavailableError(err: unknown): boolean {
  return classifyDbError(err)?.kind === 'unavailable';
}

function buildErrorBody(code: ErrorCode, field?: string): ErrorResponse {
  if (field !== undefined && field !== '') {
    return { code, field };
  }
  return { code };
}

function extractZodField(err: ZodError): string | undefined {
  const firstIssue = err.issues[0];
  if (!firstIssue || firstIssue.path.length === 0) {
    return undefined;
  }
  return firstIssue.path.map((segment) => String(segment)).join('.');
}

/**
 * Return a JSON error response in the standard `{ code, field? }` shape.
 */
export function errorResponse<S extends ErrorHttpStatus>(
  c: Context,
  status: S,
  code: ErrorCode,
  field?: string,
) {
  return c.json(buildErrorBody(code, field), status);
}

export const REPORT_ROUTE = 'reportRoute';

/**
 * Receives each unexpected error (one that answers 500) exactly once, for reporting (PLT-006 item 1).
 * It gets the error object itself; what it sends on must hold no personal data (PRV-005): never the
 * error's message, the request body, the query string or cookies.
 * A router that serves several routes behind one `/*` names the route in `c.get(REPORT_ROUTE)`, so that each is counted
 * apart (PLT-006 item 7).
 */
export type ErrorReporter = (err: unknown, c: Context) => void;

export interface ErrorHandlerOptions {
  /** Called once per unexpected error, before the 500 answer. A reporter that throws changes nothing. */
  report?: ErrorReporter;
  /**
   * Called for each failure because the database is away or too busy (PLT-006 item 5): Sentry's reporter, which sends at
   * most one a minute. The log line comes from `logger`.
   */
  reportOutage?: ErrorReporter;
  /**
   * Gets one warning per database error answered 503 (its code only, never its message). A value, not an import:
   * the SPA imports this file and it must stay free of server runtime modules (PLT-001 AC5).
   */
  logger?: Logger;
}

function callReporter(reporter: ErrorReporter | undefined, err: unknown, c: Context): void {
  try {
    reporter?.(err, c);
  } catch {
    // A failing reporter must not change the answer.
  }
}

/**
 * Log and report a failure nobody expected (PLT-006 item 5). One because the database is away or too busy is an outage,
 * not a bug: logged by its code and reported apart. Returns what `classifyDbError` says about it.
 */
export function reportFailure(err: unknown, c: Context, options: ErrorHandlerOptions): ReturnType<typeof classifyDbError> {
  const dbError = classifyDbError(err);
  if (dbError) {
    options.logger?.warn('database not available for a request', { kind: dbError.kind, code: dbError.code, method: c.req.method });
    callReporter(options.reportOutage, err, c);
  } else {
    callReporter(options.report, err, c);
  }
  return dbError;
}

/**
 * Register Hono `onError` and `notFound` handlers so every failure produces a
 * `{ code, field? }` JSON payload without prose, stack traces, or echoed input.
 * Routes handle only the errors they expect and let the rest reach this handler (#756), so every
 * unexpected error is answered the same way and reported once through `options.report`.
 */
export function registerErrorHandlers<E extends Env, S extends Schema, BasePath extends string>(
  app: Hono<E, S, BasePath>,
  options: ErrorHandlerOptions = {},
): Hono<E, S, BasePath> {
  app.onError((err, c) => {
    if (err instanceof AppError) {
      if (err.code === ERROR_CODES.REQUEST_IN_PROGRESS) c.header('Retry-After', '1');
      // A 500 that our own code raises on purpose is a fault like any other.
      if (err.status === 500) callReporter(options.report, err, c);
      return errorResponse(c, err.status, err.code, err.field);
    }

    if (err instanceof ZodError) {
      return errorResponse(c, 400, ERROR_CODES.VALIDATION_ERROR, extractZodField(err));
    }

    // PLT-017 item 2: an expected moment of a failover (or a full pool); nothing was written and the phone resends with
    // the same request id.
    const dbError = reportFailure(err, c, options);
    if (dbError) {
      c.header('Retry-After', '1');
      return errorResponse(c, 503, dbError.kind === 'unavailable' ? ERROR_CODES.DB_UNAVAILABLE : ERROR_CODES.SERVER_BUSY);
    }

    return errorResponse(c, 500, ERROR_CODES.INTERNAL_ERROR);
  });

  app.notFound((c) => errorResponse(c, 404, ERROR_CODES.NOT_FOUND));

  return app;
}
