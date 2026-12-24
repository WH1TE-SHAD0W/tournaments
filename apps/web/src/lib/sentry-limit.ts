import type { ErrorEvent } from '@sentry/react';

/**
 * Limit on the SPA's Sentry reports (PLT-006 item 7, #1578): one bad deploy on a few hundred phones would use up the
 * free plan's month and hide every later error. Counted in the browser's storage, in `beforeSend`, so a reload does not
 * start the count again.
 */

/** Reports per browser in any 24 hours. */
export const MAX_REPORTS = 3;
const DAY_MS = 24 * 60 * 60_000;
export const REPORT_COUNT_KEY = 'tournaments:sentry_reports';

/** When a report was sent and the hash of its kind: nothing else is stored. */
type Sent = [time: number, kind: number];

/**
 * What a browser gives for an error thrown by another site's script: no name, no stack. It is still
 * reported, as it has led to a real fault (#1529), but as one kind and one issue.
 */
const CROSS_ORIGIN_MESSAGE = /^Script error\.?$/;

function isCrossOrigin(event: ErrorEvent): boolean {
  const text = event.exception?.values?.at(-1)?.value ?? event.message;
  return typeof text === 'string' && CROSS_ORIGIN_MESSAGE.test(text);
}

/**
 * A failed API call's answer (`RpcError`). Every one is thrown at the same few places, so without its status and code
 * the first failure would hide all the others (#1563).
 */
function answerOf(thrown: unknown): string {
  const { name, status, code } = (thrown ?? {}) as { name?: unknown; status?: unknown; code?: unknown };
  return name === 'RpcError' ? `${String(status)}|${String(code)}` : '';
}

/** Class and the place it was thrown (Sentry lists frames oldest first). */
function kindOf(event: ErrorEvent, thrown: unknown): string {
  if (isCrossOrigin(event)) return 'cross-origin';
  const error = event.exception?.values?.at(-1);
  const frame = error?.stacktrace?.frames?.at(-1);
  return `${error?.type ?? ''}|${frame?.filename ?? ''}:${frame?.lineno ?? ''}:${frame?.colno ?? ''}|${answerOf(thrown)}`;
}

/** FNV-1a, 32 bits: `crypto.subtle` is asynchronous, and three entries a day do not collide. */
function hashOf(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return hash >>> 0;
}

function isSent(entry: unknown): entry is Sent {
  return Array.isArray(entry) && entry.length === 2 && entry.every(Number.isFinite);
}

/** What this browser sent; a damaged count is a day used up, as on the server. */
function readCount(storage: Storage, now: number): Sent[] {
  const text = storage.getItem(REPORT_COUNT_KEY);
  if (text === null) return [];
  try {
    const stored: unknown = JSON.parse(text);
    if (Array.isArray(stored) && stored.every(isSent)) return stored;
  } catch {
    // Not JSON: replaced below.
  }
  const usedUp: Sent[] = Array.from({ length: MAX_REPORTS }, () => [now, 0]);
  storage.setItem(REPORT_COUNT_KEY, JSON.stringify(usedUp));
  return usedUp;
}

/** Count one more report of this kind, or say that it may not go out. Without storage nothing may. */
function countReport(kind: string): boolean {
  try {
    const storage = globalThis.localStorage;
    const now = Date.now();
    // A time ahead of the clock (it was set back) still counts, unless it is more than a day away.
    const sent = readCount(storage, now).filter(([time]) => Math.abs(now - time) < DAY_MS);
    const hash = hashOf(kind);
    if (sent.length >= MAX_REPORTS || sent.some(([, other]) => other === hash)) return false;
    const text = JSON.stringify([...sent, [now, hash]]);
    storage.setItem(REPORT_COUNT_KEY, text);
    // Some browsers take the value and keep nothing.
    return storage.getItem(REPORT_COUNT_KEY) === text;
  } catch {
    return false;
  }
}

/**
 * The last `beforeSend` step: gives the event back once it is counted, or `null` when the limit is used up.
 * Cross-origin reports are tagged and grouped under one fingerprint.
 */
export function limitReport(event: ErrorEvent, thrown?: unknown): ErrorEvent | null {
  if (!countReport(kindOf(event, thrown))) return null;
  if (!isCrossOrigin(event)) return event;
  return { ...event, tags: { ...event.tags, cross_origin: 'yes' }, fingerprint: ['cross-origin-script-error'] };
}
