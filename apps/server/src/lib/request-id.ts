import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * One id per request (PLT-006, #1540): on every log line written while the request is handled, on its Sentry report and
 * in the `X-Request-ID` header of the answer. The logger reads it from here, so no module passes it on.
 *
 * It is not the idempotency key: `modules/idempotency` reads the header itself and takes any text as its key.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const requests = new AsyncLocalStorage<string>();

/** The client's id when it is a UUID, as the web app sends, else a new one: other text could be anything (PRV-005). */
export function requestIdFrom(header: string | undefined): string {
  const sent = header?.trim();
  return sent && UUID_RE.test(sent) ? sent : globalThis.crypto.randomUUID();
}

/** Everything `work` starts belongs to this request. */
export function withRequestId<T>(requestId: string, work: () => T): T {
  return requests.run(requestId, work);
}

/** The id of the request being handled, or nothing outside one (start, timers, live connections). */
export function currentRequestId(): string | undefined {
  return requests.getStore();
}

/**
 * Run `work` as part of no request. A pooled database connection keeps the context of the request that happened to open
 * it, so what the connection says later would be logged under that request's id.
 */
export function outsideRequests<T>(work: () => T): T {
  return requests.exit(work);
}
