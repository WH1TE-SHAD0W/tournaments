import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * One id per request (PLT-006, #1540): on every log line written while the request is handled, on its Sentry report and
 * in the `X-Request-ID` header of the answer. The logger reads it from here, so no module passes it on.
 * Cloudflare's Ray ID goes with it on the log lines and the report (item 6, #1582), to find the request in Cloudflare.
 *
 * It is not the idempotency key: `modules/idempotency` reads the header itself and takes any text as its key.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Cloudflare's own form: 16 hex digits, then perhaps the three-letter code of its data centre (PLT-006 item 6). */
const RAY_ID_RE = /^[0-9a-f]{16}(?:-[a-z]{3})?$/i;

interface RequestIds {
  requestId: string;
  rayId?: string;
}

const requests = new AsyncLocalStorage<RequestIds>();

/** The client's id when it is a UUID, as the web app sends, else a new one: other text could be anything (PRV-005). */
export function requestIdFrom(header: string | undefined): string {
  const sent = header?.trim();
  return sent && UUID_RE.test(sent) ? sent : globalThis.crypto.randomUUID();
}

/** Cloudflare's Ray ID (`CF-Ray`), or nothing when the text has another form: other text could be anything (PRV-005). */
export function rayIdFrom(header: string | undefined): string | undefined {
  const sent = header?.trim();
  return sent && RAY_ID_RE.test(sent) ? sent : undefined;
}

/** Everything `work` starts belongs to this request. */
export function withRequestId<T>(requestId: string, work: () => T, rayId?: string): T {
  return requests.run({ requestId, rayId }, work);
}

/** The id of the request being handled, or nothing outside one (start, timers, live connections). */
export function currentRequestId(): string | undefined {
  return requests.getStore()?.requestId;
}

/** The Ray ID of the request being handled, or nothing outside one or when it did not come through Cloudflare. */
export function currentRayId(): string | undefined {
  return requests.getStore()?.rayId;
}

/**
 * Run `work` as part of no request. A pooled database connection keeps the context of the request that happened to open
 * it, so what the connection says later would be logged under that request's id.
 */
export function outsideRequests<T>(work: () => T): T {
  return requests.exit(work);
}
