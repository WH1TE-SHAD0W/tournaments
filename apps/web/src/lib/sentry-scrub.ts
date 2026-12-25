import type { Breadcrumb, ErrorEvent } from '@sentry/react';

/**
 * Privacy filter for Sentry events from the SPA (PLT-006 AC2, PRV-005).
 * Pure functions, no I/O. Output is built from an allow-list of fields, so a
 * field Sentry adds later is dropped rather than leaked.
 *
 * Known remaining leak: free prose that names a person without any structure
 * (for example an error message written as "Hráč Ján Novák nenájdený") cannot
 * be recognised. The code base must never put names into error messages.
 */

const REDACTED = '[redacted]';
const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const PHONE_RE = /\+?\d[\d\s().-]{7,}\d/g;
/** `/register/confirmation/<token>` (also under a tournament's `/t/<id>/`, #1030) and the short `/p/<token>`, `/r/<token>` forms. */
const PATH_SECRET_RE = /(\/(?:register\/confirmation|p|r)\/)[^/?#\s]+/gi;
/** A URL or path followed by `?query` or `#fragment`: keep only the part before. */
const URL_QUERY_RE = /((?:\b[a-z][a-z0-9+.-]*:\/\/|\/)[^\s?#"'`<>]*)[?#][^\s"'`<>)]*/gi;
/** A bare `?key=value...` query that has no URL in front of it. */
const BARE_QUERY_RE = /\?[\w.%[\]-]+=[^\s"'`<>)]*/g;
/** Opaque run of 20+ token characters (personal tokens are 32 hex). */
const OPAQUE_RUN_RE = /[A-Za-z0-9_-]{20,}/g;
/** Whole path segment that is opaque (base64url-like, 20+ chars). */
const OPAQUE_SEGMENT_RE = /^[A-Za-z0-9_-]{20,}$/;
/** Record and request ids are UUIDs: they name no one and help find the failing record, so they stay (#1540). */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

/** Apply `mask` to everything but the UUIDs that stand alone: a run of digits in one looks like a phone number. */
function maskAroundUuids(input: string, mask: (part: string) => string): string {
  let out = '';
  let from = 0;
  for (const run of input.matchAll(OPAQUE_RUN_RE)) {
    if (!isUuid(run[0])) continue;
    out += mask(input.slice(from, run.index)) + run[0];
    from = run.index + run[0].length;
  }
  return out + mask(input.slice(from));
}

/** Mask JSON parse errors, which quote a snippet of the parsed body. */
function redactJsonSnippets(input: string): string {
  if (!/\bJSON\b/i.test(input)) {
    return input;
  }
  return input
    .replace(/"[\s\S]*"/, `"${REDACTED}"`)
    .replace(/(Unexpected (?:token|character) )'[^']*'/gi, `$1'${REDACTED}'`)
    .replace(/(Unexpected token )\S+( in JSON)/gi, `$1${REDACTED}$2`)
    .replace(/(Unrecognized token )'[^']*'/gi, `$1'${REDACTED}'`);
}

function redactStructure(input: string): string {
  return input
    .replace(PATH_SECRET_RE, `$1${REDACTED}`)
    .replace(URL_QUERY_RE, '$1')
    .replace(BARE_QUERY_RE, `?${REDACTED}`);
}

/** Used for URL paths: no opaque-run rule, so long hashed asset names survive. */
function redactBasic(input: string): string {
  return maskAroundUuids(redactStructure(input).replace(EMAIL_RE, '[redacted-email]'), (part) =>
    part.replace(PHONE_RE, '[redacted-phone]'),
  );
}

/** Mask URLs' queries, tokens, emails, phones and JSON body snippets in free text. */
export function redactText(input: string): string {
  // Order matters: emails before tokens (a long domain would split the address), tokens before
  // phones (a token with 9+ digits in a row would be split).
  const masked = redactStructure(redactJsonSnippets(input)).replace(EMAIL_RE, '[redacted-email]');
  return maskAroundUuids(masked, (part) =>
    part.replace(OPAQUE_RUN_RE, '[redacted-token]').replace(PHONE_RE, '[redacted-phone]'),
  );
}

/**
 * Reduce a URL (absolute or relative) to its origin-less path: no query string,
 * no fragment, token path segments masked.
 */
export function scrubUrl(url: string): string {
  let path: string;
  try {
    path = new URL(url, 'http://localhost').pathname;
  } catch {
    path = url.split(/[?#]/)[0] ?? '';
  }
  const masked = path
    .replace(PATH_SECRET_RE, `$1${REDACTED}`)
    .split('/')
    .map((segment) => (OPAQUE_SEGMENT_RE.test(segment) && !isUuid(segment) ? REDACTED : segment))
    .join('/');
  return redactBasic(masked);
}

const DROPPED_BREADCRUMB_CATEGORIES = new Set(['console', 'ui.click', 'ui.input']);

/** Breadcrumb filter: drops console and DOM-text crumbs, scrubs URLs and text. */
export function scrubBreadcrumb(crumb: Breadcrumb): Breadcrumb | null {
  if (crumb.category && DROPPED_BREADCRUMB_CATEGORIES.has(crumb.category)) {
    return null;
  }
  const out: Breadcrumb = {};
  if (crumb.type) out.type = crumb.type;
  if (crumb.category) out.category = crumb.category;
  if (crumb.level) out.level = crumb.level;
  if (crumb.timestamp !== undefined) out.timestamp = crumb.timestamp;
  if (typeof crumb.message === 'string') {
    out.message = redactText(crumb.message);
  }
  if (crumb.data) {
    const data: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(crumb.data)) {
      if (key === 'url' || key === 'from' || key === 'to') {
        data[key] = typeof value === 'string' ? scrubUrl(value) : REDACTED;
      } else if (key === 'status_code' || key === 'method') {
        data[key] = value;
      }
      // Everything else (request/response bodies, headers, args) is dropped.
    }
    out.data = data;
  }
  return out;
}

type Frame = NonNullable<
  NonNullable<NonNullable<ErrorEvent['exception']>['values']>[number]['stacktrace']
>['frames'];

function scrubFrames(frames: Frame): Frame {
  return frames?.map((frame) => ({
    ...(frame.filename ? { filename: scrubUrl(frame.filename) } : {}),
    ...(frame.abs_path ? { abs_path: scrubUrl(frame.abs_path) } : {}),
    ...(frame.function ? { function: redactText(frame.function) } : {}),
    ...(frame.module ? { module: redactText(frame.module) } : {}),
    ...(frame.lineno !== undefined ? { lineno: frame.lineno } : {}),
    ...(frame.colno !== undefined ? { colno: frame.colno } : {}),
    ...(frame.in_app !== undefined ? { in_app: frame.in_app } : {}),
  }));
}

/** What is read of a thrown value: `RpcError` and `RpcNetworkError` have a request id, `RpcError` also the other two. */
interface Thrown {
  status?: unknown;
  fromServer?: unknown;
  requestId?: unknown;
  cause?: unknown;
}

/** The error and the errors it wraps. */
function errorChain(error: unknown): Thrown[] {
  const chain: Thrown[] = [];
  let current: unknown = error;
  while (chain.length < 5 && current !== null && typeof current === 'object') {
    chain.push(current);
    current = (current as Thrown).cause;
  }
  return chain;
}

/**
 * The id of the request behind an error (`RpcError`, `RpcNetworkError`), its own or that of an error it wraps: the
 * server's log has the same one (#1540). Only a UUID counts, so no other text can get into a report this way.
 */
export function requestIdOf(error: unknown): string | undefined {
  return errorChain(error).map((one) => one.requestId).find(isUuid);
}

/**
 * True for our server's answer of `500`, or an error that wraps one: the server has reported it (PLT-006 item 5, #1612).
 * Not for a `500` from in front of the server (Cloudflare), nor for the `RpcError` of 500 that the app throws itself when
 * it cannot read a good answer: the server knows of neither.
 */
export function isReportedByServer(error: unknown): boolean {
  return errorChain(error).some((one) => one.status === 500 && one.fromServer === true);
}

/**
 * `beforeSend`: builds the outgoing event from allowed fields only, so names,
 * tokens, query strings, cookies and request bodies cannot pass through.
 * `error` is the thrown value, read only for its request id.
 */
export function scrubEvent(event: ErrorEvent, error?: unknown): ErrorEvent {
  const out: ErrorEvent = { type: undefined };

  const requestId = requestIdOf(error);
  if (requestId) out.tags = { request_id: requestId };

  if (event.event_id) out.event_id = event.event_id;
  if (event.timestamp !== undefined) out.timestamp = event.timestamp;
  if (event.platform) out.platform = event.platform;
  if (event.level) out.level = event.level;
  if (event.release) out.release = event.release;
  if (event.environment) out.environment = event.environment;
  if (event.sdk) out.sdk = event.sdk;

  if (typeof event.message === 'string') {
    out.message = redactText(event.message);
  }
  if (typeof event.transaction === 'string') {
    out.transaction = scrubUrl(event.transaction);
  }

  if (event.request) {
    // Cookies, query_string, data (body) and headers (incl. Referer, Cookie) are dropped.
    out.request = {
      ...(event.request.url ? { url: scrubUrl(event.request.url) } : {}),
      ...(event.request.method ? { method: event.request.method } : {}),
    };
  }

  if (event.exception?.values) {
    out.exception = {
      values: event.exception.values.map((value) => ({
        ...(value.type ? { type: redactText(value.type) } : {}),
        ...(typeof value.value === 'string' ? { value: redactText(value.value) } : {}),
        ...(value.mechanism
          ? { mechanism: { type: value.mechanism.type, handled: value.mechanism.handled } }
          : {}),
        ...(value.stacktrace?.frames
          ? { stacktrace: { frames: scrubFrames(value.stacktrace.frames) } }
          : {}),
      })),
    };
  }

  if (event.breadcrumbs) {
    out.breadcrumbs = event.breadcrumbs
      .map((crumb) => scrubBreadcrumb(crumb))
      .filter((crumb): crumb is Breadcrumb => crumb !== null);
  }

  if (event.contexts) {
    const { trace, runtime, browser, os, device } = event.contexts;
    out.contexts = {
      ...(trace
        ? {
            trace: {
              trace_id: trace.trace_id,
              span_id: trace.span_id,
              parent_span_id: trace.parent_span_id,
            },
          }
        : {}),
      ...(runtime ? { runtime: { name: runtime.name, version: runtime.version } } : {}),
      ...(browser ? { browser: { name: browser.name, version: browser.version } } : {}),
      ...(os ? { os: { name: os.name, version: os.version } } : {}),
      ...(device ? { device: { family: device.family, model: device.model } } : {}),
    } as ErrorEvent['contexts'];
  }

  return out;
}
