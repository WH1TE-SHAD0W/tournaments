import { hc } from 'hono/client';
import { scopeApiUrlToPage } from './tournament-path';
import type { AppType } from '@tournaments/server/rpc';
import { AppError, type ErrorCode } from '@tournaments/server/lib/errors';
import { currentConsoleTournamentId, scopeConsoleUrl } from './console-scope';

export interface RpcClientOptions {
  /** Optional custom base URL or client fetch implementation */
  init?: RequestInit;
  /** Custom request ID generator (defaults to a random UUID) */
  generateRequestId?: () => string;
  /** Give up waiting for an answer after this many milliseconds (default 20 000). */
  timeoutMs?: number;
}

/**
 * Custom error thrown when an RPC call fails with an API error response.
 * Carries the server's error code, the failing field and, for `429`, the waiting time in seconds.
 */
export class RpcError extends AppError {
  readonly retryAfter?: number;
  /** A refusal's reason and the ids of the matches in the way (REG-004 AC2, merge.ts); only a 409 that names them. */
  readonly reason?: string;
  readonly matchIds?: string[];
  /** A refusal whose reason is an object of codes and ids (a queue change, TAB-004 AC2): never prose. */
  readonly refusal?: Readonly<Record<string, string>>;
  /** The id the server's log has for this request, for the error report (PLT-006, #1540). */
  readonly requestId?: string;
  /** True when our server gave this answer, known by its `X-Request-ID` header; Cloudflare's own answers have none (#1612). */
  readonly fromServer?: boolean;

  constructor(
    status: number,
    code: ErrorCode,
    field?: string,
    retryAfter?: number,
    details?: { reason?: string; matchIds?: string[]; refusal?: Record<string, string>; requestId?: string; fromServer?: boolean },
  ) {
    super(status as ConstructorParameters<typeof AppError>[0], code, field);
    this.name = 'RpcError';
    if (retryAfter !== undefined) {
      this.retryAfter = retryAfter;
    }
    if (details?.reason !== undefined) this.reason = details.reason;
    if (details?.matchIds !== undefined) this.matchIds = details.matchIds;
    if (details?.refusal !== undefined) this.refusal = details.refusal;
    if (details?.requestId !== undefined) this.requestId = details.requestId;
    if (details?.fromServer) this.fromServer = true;
  }
}

/** Thrown when no answer arrived (connection lost or timeout); the attempt may be repeated. */
export class RpcNetworkError extends Error {
  /** `requestId`: the id sent with a change; a read sends none (#1540). */
  constructor(readonly timedOut: boolean, readonly requestId?: string) {
    super(timedOut ? 'TIMEOUT' : 'NETWORK');
    this.name = 'RpcNetworkError';
  }
}

/** A random UUID v4; `crypto.randomUUID` is missing on plain http, so fall back to `getRandomValues`. */
export function randomRequestId(): string {
  const c = globalThis.crypto;
  if (typeof c?.randomUUID === 'function') {
    return c.randomUUID();
  }
  const bytes = new Uint8Array(16);
  c.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const MUTATIONS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/**
 * Answers after which the same request may be sent again with the same id: gateway failures say
 * nothing about whether the server did the work, and a 429 is never stored by the server.
 */
const NO_ANSWER_STATUSES = new Set([429, 502, 503, 504]);

/** True when no answer to the request is known (connection lost, timeout, or a gateway or rate-limit answer): it may be sent again with the same id. */
export function isNoAnswer(error: unknown): boolean {
  if (error instanceof RpcNetworkError) return true;
  return error instanceof RpcError && NO_ANSWER_STATUSES.has(error.status);
}

/**
 * True when the attempt must keep its request id and be sent again with it: no answer arrived (`isNoAnswer`), or the answer is a
 * gateway failure from 520 up, or says the same request is still in progress. The same rule `customFetch` uses to keep the id.
 */
export function isUnanswered(error: unknown): boolean {
  if (isNoAnswer(error)) return true;
  return error instanceof RpcError && (error.status >= 520 || error.code === 'REQUEST_IN_PROGRESS');
}
const MAX_PENDING = 20;

/**
 * What identifies "the same request" for the request id: method, address and body, but not the
 * one-use `cfTurnstileToken`, which changes when the widget hands out a new check while the person
 * and the data stay the same. Returns `undefined` for a body that is not text (a stream, form data):
 * such a request cannot be compared, so every attempt gets a new id.
 */
function fingerprintOf(method: string, url: string, body: BodyInit | null | undefined): string | undefined {
  if (body === undefined || body === null) return `${method} ${url} `;
  if (typeof body !== 'string') return undefined;
  let text = body;
  try {
    const parsed: unknown = JSON.parse(body);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'cfTurnstileToken' in parsed) {
      const { cfTurnstileToken: _once, ...rest } = parsed as Record<string, unknown>;
      text = JSON.stringify(rest);
    }
  } catch {
    // Not JSON: compare the text as it is.
  }
  return `${method} ${url} ${text}`;
}

/** A reason object with a string `code` (codes and ids only); its string fields are kept, anything else is dropped. */
function readRefusal(reason: unknown): Record<string, string> | undefined {
  if (!reason || typeof reason !== 'object' || Array.isArray(reason)) return undefined;
  const entries = Object.entries(reason as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string');
  const refusal = Object.fromEntries(entries);
  return typeof refusal.code === 'string' ? refusal : undefined;
}

function readRetryAfter(response: Response, body: { retryAfter?: unknown }): number | undefined {
  if (typeof body.retryAfter === 'number' && Number.isFinite(body.retryAfter) && body.retryAfter >= 0) {
    return Math.ceil(body.retryAfter);
  }
  const header = Number(response.headers.get('Retry-After'));
  return Number.isFinite(header) && header > 0 ? Math.ceil(header) : undefined;
}

/**
 * Wraps Hono's `hc<AppType>` client so that:
 * - Every mutation (POST, PUT, PATCH, DELETE) gets an `X-Request-ID` header (PLT-001 AC2).
 * - Each attempt gets a new id. The same id is sent again only when the very same request (method,
 *   address and body, apart from a Turnstile token) is repeated after no answer arrived (connection
 *   lost, timeout, 429, 502 to 504, or the answer's body was cut off). The id is forgotten only after
 *   the answer's body has been read completely.
 *   Two identical mutations sent at the same moment share one id, so the server treats them as one;
 *   that is wanted for a double tap. A body that is not text gets a new id every time.
 *   After any other answer, a refusal included, the next attempt gets a new id: the server stores
 *   answers under their id and would replay a refusal.
 * - Non-2xx responses are thrown as typed `RpcError` carrying the machine-readable error code,
 *   the field and the waiting time of a `429` (PLT-001 AC5).
 */
export function createTypedApiClient(baseUrl = '', options: RpcClientOptions = {}) {
  const generateId = options.generateRequestId ?? randomRequestId;
  const timeoutMs = options.timeoutMs ?? 20_000;

  /** Attempts that got no answer, keyed by the content of the request (never by address alone). */
  const unanswered = new Map<string, string>();

  const customFetch: typeof fetch = async (requested, init) => {
    // A page under `/t/<id>/` calls that tournament's endpoints (#1030, DSH-001 item 4), and on a chosen tournament's
    // console address admin requests go to that tournament (ADM-011 item 3, console-scope.ts): one rewrite for every route.
    const scope = (url: string) => scopeConsoleUrl(scopeApiUrlToPage(url), currentConsoleTournamentId());
    const input: Parameters<typeof fetch>[0] =
      typeof requested === 'string' ? scope(requested) : requested instanceof URL ? new URL(scope(requested.toString())) : requested;
    const method = (init?.method ?? 'GET').toUpperCase();
    const isMutation = MUTATIONS.has(method);

    const headers = new Headers(init?.headers);
    let fingerprint: string | undefined;

    if (isMutation) {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      fingerprint = fingerprintOf(method, url, init?.body);
      let requestId = headers.get('X-Request-ID') || (fingerprint === undefined ? undefined : unanswered.get(fingerprint));
      if (!requestId) {
        requestId = generateId();
      }
      headers.set('X-Request-ID', requestId);
      if (fingerprint !== undefined) {
        unanswered.delete(fingerprint);
        if (unanswered.size >= MAX_PENDING) {
          const oldest = unanswered.keys().next().value;
          if (oldest !== undefined) unanswered.delete(oldest);
        }
        // Remember it until an answer has been read; cleared below.
        unanswered.set(fingerprint, requestId);
      }
    }

    const controller = new AbortController();
    const outer = init?.signal;
    const onAbort = () => controller.abort();
    outer?.addEventListener('abort', onAbort);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    // The timer runs until the whole body has been read: a server that sends the head and then stalls
    // must not leave the caller waiting for ever. The body is read here, once, and handed on as a new
    // Response; if it fails, the attempt counts as unanswered and keeps its id.
    let response: Response;
    try {
      const received = await fetch(input, { ...init, headers, signal: controller.signal });
      const noBody = received.status === 204 || received.status === 205 || received.status === 304;
      const body = noBody ? null : await received.arrayBuffer();
      response = new Response(body, { status: received.status, statusText: received.statusText, headers: received.headers });
    } catch {
      if (outer?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      throw new RpcNetworkError(timedOut, headers.get('X-Request-ID') ?? undefined);
    } finally {
      clearTimeout(timer);
      outer?.removeEventListener('abort', onAbort);
    }

    if (!response.ok) {
      let errorData: { code?: ErrorCode; field?: string; retryAfter?: unknown; reason?: unknown; matchIds?: unknown } = {};
      try {
        errorData = await response.json();
      } catch {
        // ignore JSON parse failure
      }
      // The same id is kept while the server has no answer to store: a gateway or rate-limit answer, a request still
      // running with this id (REQUEST_IN_PROGRESS), and 520 and above (the edge's failures). Any other answer ends it.
      const keepsId = NO_ANSWER_STATUSES.has(response.status) || response.status >= 520 || errorData.code === 'REQUEST_IN_PROGRESS';
      if (fingerprint !== undefined && !keepsId) {
        unanswered.delete(fingerprint);
      }
      const code = errorData.code ?? ('INTERNAL_ERROR' as ErrorCode);
      const matchIds = Array.isArray(errorData.matchIds) ? errorData.matchIds.filter((id): id is string => typeof id === 'string') : undefined;
      const reason = typeof errorData.reason === 'string' ? errorData.reason : undefined;
      const refusal = readRefusal(errorData.reason);
      const answeredId = response.headers.get('X-Request-ID');
      throw new RpcError(response.status, code, errorData.field, readRetryAfter(response, errorData), {
        reason,
        matchIds,
        refusal,
        requestId: answeredId ?? headers.get('X-Request-ID') ?? undefined,
        fromServer: answeredId !== null,
      });
    }
    if (fingerprint !== undefined) {
      unanswered.delete(fingerprint);
    }

    return response;
  };

  const client = hc<AppType>(baseUrl, {
    fetch: customFetch,
    ...(options.init ? { init: options.init } : {}),
  });

  return {
    client,
    /** Number of attempts that got no answer and would be repeated with the same id. */
    pendingAttempts() {
      return unanswered.size;
    },
  };
}

export const api = createTypedApiClient().client;
