import type { ErrorEvent } from '@sentry/react';

/**
 * Limit on the SPA's Sentry reports (PLT-006, #1541): one repeating error on a few hundred phones would
 * use up the plan's quota and hide every later error. Counted per page load, in `beforeSend`.
 */

/** Reports of our own errors per page load. */
export const MAX_REPORTS = 10;
/** Reports with the same class and first stack position (and, for an API failure, status and code) per page load. */
export const MAX_SAME_REPORTS = 2;
/**
 * What a browser gives for an error thrown by another site's script: no name, no stack. It is still
 * reported, as it has led to a real fault (#1529), but apart from our own errors.
 */
const CROSS_ORIGIN_MESSAGE = /^Script error\.?$/;

function isCrossOrigin(event: ErrorEvent): boolean {
  const text = event.exception?.values?.at(-1)?.value ?? event.message;
  return typeof text === 'string' && CROSS_ORIGIN_MESSAGE.test(text);
}

/**
 * A failed API call's answer (`RpcError`). Every one is thrown at the same few places, so without its status and code
 * the first failures would use up the limit of all the others (#1563).
 */
function answerOf(thrown: unknown): string {
  const { name, status, code } = (thrown ?? {}) as { name?: unknown; status?: unknown; code?: unknown };
  return name === 'RpcError' ? `${String(status)}|${String(code)}` : '';
}

/** Class and the place it was thrown (Sentry lists frames oldest first). */
function fingerprintOf(event: ErrorEvent): string {
  const error = event.exception?.values?.at(-1);
  const frame = error?.stacktrace?.frames?.at(-1);
  return `${error?.type ?? ''}|${frame?.filename ?? ''}:${frame?.lineno ?? ''}:${frame?.colno ?? ''}`;
}

/**
 * A `beforeSend` step for one page load: gives the event back, or `null` when its limit is used up.
 * Cross-origin reports are tagged, grouped under one fingerprint and counted on their own.
 */
export function createReportLimit(): (event: ErrorEvent, thrown?: unknown) => ErrorEvent | null {
  let sent = 0;
  let crossOrigin = 0;
  const same = new Map<string, number>();

  return (event, thrown) => {
    if (isCrossOrigin(event)) {
      if (crossOrigin >= MAX_SAME_REPORTS) return null;
      crossOrigin += 1;
      return { ...event, tags: { ...event.tags, cross_origin: 'yes' }, fingerprint: ['cross-origin-script-error'] };
    }
    const key = `${fingerprintOf(event)}|${answerOf(thrown)}`;
    const count = same.get(key) ?? 0;
    if (sent >= MAX_REPORTS || count >= MAX_SAME_REPORTS) return null;
    sent += 1;
    same.set(key, count + 1);
    return event;
  };
}
