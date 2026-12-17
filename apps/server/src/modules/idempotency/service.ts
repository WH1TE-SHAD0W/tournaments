import { and, eq, lt, not, like, sql } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import type { Db } from '../../lib/db.js';
import { ERROR_CODES, errorResponse } from '../../lib/errors.js';
import { idempotencyRequests } from './schema.js';
import { ENCRYPTED_PREFIX, decryptReply, encryptReply } from './crypto.js';

/** Stored replies are removed after this long (Default on PLT-001 item 2). */
export const REPLY_RETENTION_MS = 48 * 60 * 60 * 1000;
/** A claimed request that never stored its answer (crashed server) is released after this long. */
const STALE_PENDING_MS = 10 * 60 * 1000;
/** Status of a row that is claimed but whose request is still running. Nothing else uses 0. */
const PENDING_STATUS = 0;
/** How long a repeat waits for the first request, and how often it looks. */
const WAIT_MS = 30_000;
const POLL_MS = 100;
const PRUNE_EVERY_MS = 10 * 60 * 1000;

type StoredRow = typeof idempotencyRequests.$inferSelect;

/** What is encrypted into `response_body`. */
interface Envelope {
  body: string;
}

export type OpenedReply =
  | { kind: 'reply'; status: number; body: unknown }
  | { kind: 'unreadable' }
  | { kind: 'other-route' };

function parseBody(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/**
 * Opens a stored row for a repeat. The request body is not compared: a repeat with the same id
 * always gets the first answer (PLT-001 AC2/AC3), whatever it now says.
 * A row from before encryption (no prefix) is replayed as it is and encrypted in place.
 */
export async function openStoredReply(
  db: Db,
  row: StoredRow,
  route: string,
): Promise<OpenedReply> {
  if (row.route !== route) return { kind: 'other-route' };

  if (!row.responseBody.startsWith(ENCRYPTED_PREFIX)) {
    // Written before replies were encrypted: still answer, and encrypt it now.
    await db
      .update(idempotencyRequests)
      .set({ responseBody: encryptReply(row.requestId, JSON.stringify({ body: row.responseBody } satisfies Envelope)) })
      .where(eq(idempotencyRequests.requestId, row.requestId));
    return { kind: 'reply', status: row.status, body: parseBody(row.responseBody) };
  }

  const plain = decryptReply(row.requestId, row.responseBody);
  if (plain === null) return { kind: 'unreadable' };
  const envelope = JSON.parse(plain) as Envelope;
  return { kind: 'reply', status: row.status, body: parseBody(envelope.body) };
}

function sealReply(requestId: string, bodyText: string): string {
  return encryptReply(requestId, JSON.stringify({ body: bodyText } satisfies Envelope));
}

/** Refusal for a repeat that cannot be answered with the first result. It never runs the mutation. */
function refuse(c: Context, opened: Exclude<OpenedReply, { kind: 'reply' }>) {
  void opened;
  return errorResponse(c, 409, ERROR_CODES.CONFLICT);
}

let lastPrune = 0;

/**
 * Removes stored replies older than 48 hours, and claims whose request stopped long ago.
 * A claim that is still young (a running request) is never removed.
 */
export async function pruneIdempotency(db: Db, now: Date = new Date()): Promise<number> {
  const replies = await db
    .delete(idempotencyRequests)
    .where(
      and(
        not(eq(idempotencyRequests.status, PENDING_STATUS)),
        lt(idempotencyRequests.createdAt, new Date(now.getTime() - REPLY_RETENTION_MS)),
      ),
    )
    .returning({ id: idempotencyRequests.requestId });
  const stale = await db
    .delete(idempotencyRequests)
    .where(
      and(
        eq(idempotencyRequests.status, PENDING_STATUS),
        lt(idempotencyRequests.createdAt, new Date(now.getTime() - STALE_PENDING_MS)),
      ),
    )
    .returning({ id: idempotencyRequests.requestId });
  // Encrypt rows that still hold a readable reply from before encryption.
  const legacy = await db
    .select()
    .from(idempotencyRequests)
    .where(and(not(like(idempotencyRequests.responseBody, `${ENCRYPTED_PREFIX}%`)), not(eq(idempotencyRequests.status, PENDING_STATUS))));
  for (const row of legacy) {
    await db
      .update(idempotencyRequests)
      .set({ responseBody: sealReply(row.requestId, row.responseBody) })
      .where(eq(idempotencyRequests.requestId, row.requestId));
  }
  return replies.length + stale.length;
}

/** Prunes at most every 10 minutes per process, without making the caller wait. */
function prunePeriodically(db: Db): void {
  const now = Date.now();
  if (now - lastPrune < PRUNE_EVERY_MS) return;
  lastPrune = now;
  void pruneIdempotency(db).catch(() => {
    // The next store tries again.
  });
}

export interface IdempotencyService {
  checkAndStore(
    requestId: string,
    route: string,
    executeMutation: () => Promise<{ status: number; body: unknown }>,
    txDb?: Db
  ): Promise<{ status: number; body: unknown; replayed: boolean }>;
}

export function createIdempotencyService(db: Db): IdempotencyService {
  return {
    async checkAndStore(requestId, route, executeMutation, txDb = db) {
      const existing = await txDb
        .select()
        .from(idempotencyRequests)
        .where(eq(idempotencyRequests.requestId, requestId))
        .limit(1);

      if (existing.length > 0) {
        const opened = await openStoredReply(txDb, existing[0], route);
        if (opened.kind === 'reply') {
          return { status: opened.status, body: opened.body, replayed: true };
        }
        // Another route's id, or a reply that can no longer be read: never run the mutation again.
        throw new IdempotencyConflictError();
      }

      const result = await executeMutation();
      const responseBodyStr = typeof result.body === 'string' ? result.body : JSON.stringify(result.body);

      await txDb.insert(idempotencyRequests).values({
        requestId,
        route,
        status: result.status,
        responseBody: sealReply(requestId, responseBodyStr),
      });
      prunePeriodically(db);

      return {
        status: result.status,
        body: result.body,
        replayed: false,
      };
    },
  };
}

/** Thrown by `checkAndStore` when the request id cannot be answered with its first result. */
export class IdempotencyConflictError extends Error {
  constructor() {
    super(ERROR_CODES.CONFLICT);
    this.name = 'IdempotencyConflictError';
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function createIdempotencyMiddleware(db: Db): MiddlewareHandler {
  const service = createIdempotencyService(db);
  return async (c: Context, next) => {
    const requestId = c.req.header('x-request-id') || c.req.query('requestId');
    if (!requestId || typeof requestId !== 'string' || requestId.trim() === '') {
      return errorResponse(c, 400, ERROR_CODES.VALIDATION_ERROR);
    }

    const route = c.req.path;
    // Claim the request id with a placeholder row instead of holding a database connection or lock
    // while the request runs: the first request inserts it, a repeat that arrives meanwhile waits
    // for the final answer and gets that one. (Existing columns only; status 0 means "running".)
    const claimed = await db
      .insert(idempotencyRequests)
      .values({ requestId, route, status: PENDING_STATUS, responseBody: '' })
      .onConflictDoNothing()
      .returning({ id: idempotencyRequests.requestId });

    if (claimed.length === 0) {
      const waitUntil = Date.now() + WAIT_MS;
      for (;;) {
        const [row] = await db
          .select()
          .from(idempotencyRequests)
          .where(eq(idempotencyRequests.requestId, requestId))
          .limit(1);
        if (!row) {
          // The first request failed and released its claim: try to claim it ourselves.
          return middlewareStartOver(c, next, db, requestId, route, service);
        }
        if (row.status !== PENDING_STATUS) {
          const opened = await openStoredReply(db, row, route);
          if (opened.kind === 'reply') {
            c.header('X-Idempotent-Replay', 'true');
            return c.json(opened.body as never, opened.status as Parameters<Context['json']>[1]);
          }
          return refuse(c, opened);
        }
        if (Date.now() >= waitUntil) return errorResponse(c, 409, ERROR_CODES.CONFLICT);
        await sleep(POLL_MS);
      }
    }

    return runClaimed(c, next, db, requestId, service);
  };
}

async function middlewareStartOver(
  c: Context,
  next: () => Promise<void>,
  db: Db,
  requestId: string,
  route: string,
  service: IdempotencyService,
) {
  const claimed = await db
    .insert(idempotencyRequests)
    .values({ requestId, route, status: PENDING_STATUS, responseBody: '' })
    .onConflictDoNothing()
    .returning({ id: idempotencyRequests.requestId });
  if (claimed.length === 0) return errorResponse(c, 409, ERROR_CODES.CONFLICT);
  return runClaimed(c, next, db, requestId, service);
}

async function runClaimed(
  c: Context,
  next: () => Promise<void>,
  db: Db,
  requestId: string,
  service: IdempotencyService,
): Promise<Response | void> {
  c.set('requestId', requestId);
  c.set('idempotencyService', service);

  const release = () =>
    db
      .delete(idempotencyRequests)
      .where(and(eq(idempotencyRequests.requestId, requestId), eq(idempotencyRequests.status, PENDING_STATUS)))
      .catch(() => undefined);

  try {
    await next();
  } catch (err) {
    await release();
    throw err;
  }

  const status = c.res.status;
  if (status >= 200 && status < 500) {
    try {
      const textBody = await c.res.clone().text();
      await db
        .update(idempotencyRequests)
        .set({ status, responseBody: sealReply(requestId, textBody), createdAt: sql`now()` })
        .where(and(eq(idempotencyRequests.requestId, requestId), eq(idempotencyRequests.status, PENDING_STATUS)));
      prunePeriodically(db);
    } catch {
      await release();
    }
  } else {
    // 5xx is never stored, so the same request id can be retried.
    await release();
  }
}
