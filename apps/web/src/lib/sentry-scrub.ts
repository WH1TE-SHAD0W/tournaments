import type { Breadcrumb, ErrorEvent } from '@sentry/react';

/**
 * Privacy filter for Sentry events from the SPA (PLT-006 AC2, PRV-005).
 * Pure functions, no I/O. Mirrors the server's `redact()` rules for free text.
 */

const REDACTED = '[redacted]';
const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const PHONE_RE = /\+?\d[\d\s().-]{7,}\d/g;
const QUERY_SECRET_RE = /([?&](?:t|token|key|registrationKey|pin)=)[^&\s#]+/gi;
/** `/register/confirmation/<token>` and the short `/p/<token>`, `/r/<token>` forms. */
const PATH_SECRET_RE = /(\/(?:register\/confirmation|p|r)\/)[^/?#\s]+/gi;
/** Opaque path segment (base64url-like, 20+ chars): treated as a token. */
const OPAQUE_SEGMENT_RE = /^[A-Za-z0-9_-]{20,}$/;

/** Mask emails, phones and token-bearing URL fragments in free text. */
export function redactText(input: string): string {
  return input
    .replace(PATH_SECRET_RE, `$1${REDACTED}`)
    .replace(QUERY_SECRET_RE, `$1${REDACTED}`)
    .replace(EMAIL_RE, '[redacted-email]')
    .replace(PHONE_RE, '[redacted-phone]');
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
    .map((segment) => (OPAQUE_SEGMENT_RE.test(segment) ? REDACTED : segment))
    .join('/');
  return redactText(masked);
}

const DROPPED_BREADCRUMB_CATEGORIES = new Set(['console', 'ui.click', 'ui.input']);

/** Breadcrumb filter: drops console and DOM-text crumbs, scrubs URLs and text. */
export function scrubBreadcrumb(crumb: Breadcrumb): Breadcrumb | null {
  if (crumb.category && DROPPED_BREADCRUMB_CATEGORIES.has(crumb.category)) {
    return null;
  }
  const out: Breadcrumb = { ...crumb };
  if (typeof out.message === 'string') {
    out.message = redactText(out.message);
  }
  if (out.data) {
    const data: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(out.data)) {
      if (key === 'url' || key === 'from' || key === 'to') {
        data[key] = typeof value === 'string' ? scrubUrl(value) : REDACTED;
      } else if (key === 'status_code' || key === 'method' || key === 'type') {
        data[key] = value;
      }
      // Everything else (request/response bodies, headers, args) is dropped.
    }
    out.data = data;
  }
  return out;
}

/** `beforeSend`: strips names, tokens, query strings, cookies and request bodies. */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  const out: ErrorEvent = { ...event };

  delete out.user;
  delete out.extra;
  delete out.server_name;
  delete out.modules;

  if (typeof out.message === 'string') {
    out.message = redactText(out.message);
  }
  if (typeof out.transaction === 'string') {
    out.transaction = scrubUrl(out.transaction);
  }

  if (out.request) {
    const request: NonNullable<ErrorEvent['request']> = {};
    if (out.request.url) {
      request.url = scrubUrl(out.request.url);
    }
    if (out.request.method) {
      request.method = out.request.method;
    }
    // Cookies, query_string, data (body) and headers (incl. Referer, Cookie) are dropped.
    out.request = request;
  }

  if (out.exception?.values) {
    out.exception = {
      ...out.exception,
      values: out.exception.values.map((value) => ({
        ...value,
        ...(typeof value.value === 'string' ? { value: redactText(value.value) } : {}),
        ...(value.stacktrace?.frames
          ? {
              stacktrace: {
                ...value.stacktrace,
                frames: value.stacktrace.frames.map((frame) => ({
                  ...frame,
                  ...(frame.filename ? { filename: scrubUrl(frame.filename) } : {}),
                  ...(frame.abs_path ? { abs_path: scrubUrl(frame.abs_path) } : {}),
                  vars: undefined,
                })),
              },
            }
          : {}),
      })),
    };
  }

  if (out.breadcrumbs) {
    out.breadcrumbs = out.breadcrumbs
      .map((crumb) => scrubBreadcrumb(crumb))
      .filter((crumb): crumb is Breadcrumb => crumb !== null);
  }

  if (out.contexts) {
    const { trace, runtime, browser, os, device } = out.contexts;
    out.contexts = { trace, runtime, browser, os, device };
  }

  return out;
}
