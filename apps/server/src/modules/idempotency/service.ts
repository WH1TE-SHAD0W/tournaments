import { and, eq, gte, lt, not, like } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES, errorResponse } from '../../lib/errors.js';
import { errorClass, errorCode } from '../../lib/error-info.js';
import { createLogger, type Logger } from '../../lib/logger.js';
import { idempotencyRequests } from './schema.js';
import { ENCRYPTED_PREFIX, decryptReply, encryptReply, replyAad, replyKey } from './crypto.js';

/** Stored replies are removed after this long (Default on PLT-001 item 2). */
export const REPLY_RETENTION_MS = 48 * 60 * 60 * 1000;
/** A claimed request that never stored its answer (crashed server) is released after this long. */
const STALE_PENDING_MS = 10 * 60 * 1000;
/** Status of a row that is claimed while its request still runs. Never a reply: nothing else uses 0. */
const PENDING_STATUS = 0;
/** How long a repeat waits for the first request, and how it backs off while it waits. */
const WAIT_MS = 30_000;
const POLL_MIN_MS = 50;
const POLL_MAX_MS = 500;
const SAVE_ATTEMPTS = 3;
const PRUNE_EVERY_MS = 10 * 60 * 1000;
const PRUNE_FIRST_AFTER_MS = 1000;

type StoredRow = typeof idempotencyRequests.$inferSelect;
type Executor = Db;

/** What is encrypted into `response_body`. */
interface Envelope {
  body: string;
}

export type OpenedReply =
  | { kind: 'reply'; status: number; body: unknown }
  | { kind: 'unreadable' }
  | { kind: 'pending' }
  | { kind: 'other-route' };

/** The route a reply is stored under: the method with the path, so PATCH and DELETE never replay each other. */
export function routeKey(method: string, path: string): string {
  return `${method.toUpperCase()} ${path}`;
}

/** Rows written before the method was stored hold the path only; they match any method on that path. */
function sameRoute(storedRoute: string, route: string): boolean {
  if (storedRoute === route) return true;
  const space = route.indexOf(' ');
  return space > 0 && !storedRoute.includes(' ') && route.slice(space + 1) === storedRoute;
}

function parseBody(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function sealReply(requestId: string, route: string, status: number, bodyText: string): string {
  return encryptReply(replyAad(requestId, route, status), JSON.stringify({ body: bodyText } satisfies Envelope));
}

/**
 * Opens a stored row for a repeat. The request body is not compared: a repeat with the same id
 * always gets the first answer (PLT-001 AC2/AC3), whatever it now says. A row from before
 * encryption (no prefix) is replayed as it is and encrypted in place. Status 0 is never a reply.
 */
export async function openStoredReply(db: Executor, row: StoredRow, route: string): Promise<OpenedReply> {
  if (row.status === PENDING_STATUS) return { kind: 'pending' }; // a claim, never a reply
  if (!sameRoute(row.route, route)) return { kind: 'other-route' };

  if (!row.responseBody.startsWith(ENCRYPTED_PREFIX)) {
    await db
      .update(idempotencyRequests)
      .set({ responseBody: sealReply(row.requestId, row.route, row.status, row.responseBody) })
      .where(eq(idempotencyRequests.requestId, row.requestId));
    return { kind: 'reply', status: row.status, body: parseBody(row.responseBody) };
  }

  const plain = decryptReply(replyAad(row.requestId, row.route, row.status), row.responseBody);
  if (plain === null) return { kind: 'unreadable' };
  const envelope = JSON.parse(plain) as Envelope;
  return { kind: 'reply', status: row.status, body: parseBody(envelope.body) };
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function readRow(db: Executor, requestId: string): Promise<StoredRow | undefined> {
  const [row] = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, requestId)).limit(1);
  return row;
}

/** Claims the request id with a placeholder row. True when this call made the claim. */
async function tryClaim(db: Executor, requestId: string, route: string): Promise<boolean> {
  const claimed = await db
    .insert(idempotencyRequests)
    .values({ requestId, route, status: PENDING_STATUS, responseBody: '' })
    .onConflictDoNothing()
    .returning({ id: idempotencyRequests.requestId });
  return claimed.length > 0;
}

async function storeReply(db: Executor, requestId: string, route: string, status: number, bodyText: string): Promise<void> {
  await db
    .update(idempotencyRequests)
    .set({ status, responseBody: sealReply(requestId, route, status, bodyText), createdAt: sql`now()` })
    .where(and(eq(idempotencyRequests.requestId, requestId), eq(idempotencyRequests.status, PENDING_STATUS)));
}

/** Thrown by `checkAndStore` when the request id cannot be answered with its first result. */
export class IdempotencyConflictError extends AppError {
  constructor(code: typeof ERROR_CODES.CONFLICT | typeof ERROR_CODES.REQUEST_IN_PROGRESS = ERROR_CODES.CONFLICT) {
    super(409, code);
    this.name = 'IdempotencyConflictError';
  }
}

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
      .set({ responseBody: sealReply(row.requestId, row.route, row.status, row.responseBody) })
      .where(eq(idempotencyRequests.requestId, row.requestId));
  }
  return replies.length + stale.length;
}

const pruning = new WeakSet<object>();

/**
 * Prunes once shortly after start and then every 10 minutes, also when there is no traffic. The
 * timers are unref'd, so they never keep the process alive. A failed prune logs its error code only.
 */
export function startIdempotencyPruning(
  db: Db,
  options: { everyMs?: number; firstAfterMs?: number; logger?: Logger } = {},
): { stop(): void } {
  const logger = options.logger ?? createLogger();
  const run = () => {
    if ((db.$client as { ended?: boolean }).ended) return; // the pool is closed: shutting down
    pruneIdempotency(db).catch((err: unknown) => {
      // Drizzle wraps the Postgres error: its code is in `cause`.
      const wrapped = err as { code?: unknown; cause?: { code?: unknown } } | null;
      const code = wrapped?.cause?.code ?? wrapped?.code;
      logger.warn('idempotency prune failed', { code: typeof code === 'string' ? code : 'unknown' });
    });
  };
  const first = setTimeout(run, options.firstAfterMs ?? PRUNE_FIRST_AFTER_MS);
  const every = setInterval(run, options.everyMs ?? PRUNE_EVERY_MS);
  first.unref();
  every.unref();
  return {
    stop() {
      clearTimeout(first);
      clearInterval(every);
    },
  };
}

/**
 * HOW A ROUTE STORES ITS REPLY INSIDE ITS OWN TRANSACTION (behind `createIdempotencyMiddleware`):
 *
 *   const service = c.get('idempotencyService');            // bound to this request's claim
 *   const result = await db.transaction(async (tx) =>
 *     service.checkAndStore(requestId, route, async () => {
 *       ... do the writes with `tx` ...
 *       return { status: 201, body };                       // what a repeat will get
 *     }, tx));                                              // pass the transaction as `txDb`
 *   return c.json(result.body, result.status);            // a 204/304 needs c.body(null, status)
 *
 * Inside the transaction use only `tx`, never `db` (a second connection would not see the claim and
 * could deadlock on it), and let the transaction commit right after `checkAndStore` returns, with
 * nothing slow in between. Behind the middleware `checkAndStore` refuses to run without `tx`.
 *
 * A route that wants to FAIL must throw (the transaction then rolls back). A returned 5xx only
 * releases the claim: the transaction still commits whatever the mutation wrote.
 *
 * The middleware has already claimed the request id (a placeholder row, status 0). Because the
 * service knows that claim is the caller's own, it runs the mutation and updates the placeholder
 * through `tx`: the writes and the stored reply commit, or roll back, together. After a rollback
 * the placeholder is still pending, and the middleware releases it when the handler answers 5xx, so
 * a retry runs again. If the route does not use this path, the middleware stores the HTTP reply
 * after the handler returns; a crash between the commit and that store can run the mutation again
 * once the claim is pruned (10 minutes), which is why routes that write should use this path.
 */
export interface IdempotencyService {
  checkAndStore(
    requestId: string,
    route: string,
    executeMutation: () => Promise<{ status: number; body: unknown }>,
    txDb?: Db
  ): Promise<{ status: number; body: unknown; replayed: boolean }>;
}

/**
 * `ownClaim` is the request id the idempotency middleware has already claimed for this request:
 * `checkAndStore` then runs the mutation and updates that placeholder instead of waiting on it.
 */
export function createIdempotencyService(db: Db, options: { ownClaim?: string; waitMs?: number } = {}): IdempotencyService {
  return {
    async checkAndStore(requestId, route, executeMutation, txDb = db) {
      if (options.ownClaim === requestId && txDb === db) {
        // The mutation must commit together with the stored reply: pass the transaction.
        throw new Error('checkAndStore behind the idempotency middleware needs the route\'s transaction');
      }
      const runAndStore = async (storedRoute: string, claimedHere: boolean) => {
        let result: { status: number; body: unknown };
        try {
          result = await executeMutation();
        } catch (err) {
          if (claimedHere) {
            // Not in a transaction the claim would stay; in one it is already rolled back.
            await txDb
              .delete(idempotencyRequests)
              .where(and(eq(idempotencyRequests.requestId, requestId), eq(idempotencyRequests.status, PENDING_STATUS)))
              .catch(() => undefined);
          }
          throw err;
        }
        if (result.status >= 500) {
          // A 5xx is never stored: release the claim so that the same request id can be retried.
          await txDb
            .delete(idempotencyRequests)
            .where(and(eq(idempotencyRequests.requestId, requestId), eq(idempotencyRequests.status, PENDING_STATUS)));
          return { status: result.status, body: result.body, replayed: false };
        }
        const bodyText = typeof result.body === 'string' ? result.body : JSON.stringify(result.body);
        await storeReply(txDb, requestId, storedRoute, result.status, bodyText);
        return { status: result.status, body: result.body, replayed: false };
      };

      const deadline = Date.now() + (options.waitMs ?? WAIT_MS);
      let delay = POLL_MIN_MS;
      for (;;) {
        if (await tryClaim(txDb, requestId, route)) return runAndStore(route, true);

        const row = await readRow(txDb, requestId);
        if (row && row.status === PENDING_STATUS && options.ownClaim === requestId) {
          return runAndStore(row.route, false); // the middleware's own placeholder
        }
        if (row && row.status !== PENDING_STATUS) {
          const opened = await openStoredReply(txDb, row, route);
          if (opened.kind === 'reply') return { status: opened.status, body: opened.body, replayed: true };
          // Another route's id, or a reply that can no longer be read: never run the mutation again.
          throw new IdempotencyConflictError(opened.kind === 'pending' ? ERROR_CODES.REQUEST_IN_PROGRESS : ERROR_CODES.CONFLICT);
        }
        if (Date.now() >= deadline) throw new IdempotencyConflictError(ERROR_CODES.REQUEST_IN_PROGRESS);
        await sleep(delay);
        delay = Math.min(delay * 1.5, POLL_MAX_MS);
      }
    },
  };
}

/**
 * PLT-001 item 2 (#758): the pattern above for a route behind `createIdempotencyMiddleware`. Opens ONE
 * transaction, runs `mutate` on it (a service whose own `db.transaction` becomes a savepoint, so its
 * locks and its lock order stay as they are), builds the HTTP body with `toBody` and stores it as the
 * reply for this request id in that same transaction. The change and its stored answer commit
 * together: a server that stops after the commit leaves a final reply, never a claim that a repeat
 * could run again. A mutation that throws rolls back everything (the middleware then stores the 4xx
 * or releases the claim on a 5xx, as before). Without the middleware on the context it only runs.
 * The only write to the claim row is the reply at the end, after every lock the service takes.
 *
 * `toStored` is for an answer that holds a secret which may be kept nowhere, not even encrypted (PRV-005
 * item 10): it makes the body that is stored and that a repeat gets. The first caller still gets the full
 * one. The middleware does not store the full answer afterwards: it only fills a claim that is still pending.
 */
export async function answerInTransaction<T, B, S extends ContentfulStatusCode>(
  c: Context,
  db: Db,
  status: S,
  mutate: (tx: Db) => Promise<T>,
  toBody: (value: T) => B,
  toStored: (body: B) => B = (body) => body,
): Promise<{ status: S; body: B }> {
  const service = c.get('idempotencyService' as never) as IdempotencyService | undefined;
  const requestId = c.get('requestId' as never) as string | undefined;
  if (!service || !requestId) return { status, body: toBody(await mutate(db)) };
  const route = routeKey(c.req.method, c.req.path);
  return db.transaction(async (tx) => {
    const txDb = tx as unknown as Db;
    let first: { body: B } | undefined;
    const out = await service.checkAndStore(requestId, route, async () => {
      first = { body: toBody(await mutate(txDb)) };
      return { status, body: toStored(first.body) };
    }, txDb);
    return { status: out.status as S, body: !out.replayed && first ? first.body : (out.body as B) };
  });
}

function inProgress(c: Context) {
  c.header('Retry-After', '1');
  return errorResponse(c, 409, ERROR_CODES.REQUEST_IN_PROGRESS);
}

/** `waitMs`: how long a repeat waits for a request that is still running (default 30 s). */
export function createIdempotencyMiddleware(db: Db, options: { waitMs?: number; logger?: Logger } = {}): MiddlewareHandler {
  const logger = options.logger ?? createLogger();
  if (!pruning.has(db)) {
    pruning.add(db);
    startIdempotencyPruning(db);
  }
  return async (c: Context, next) => {
    const requestId = c.req.header('x-request-id') || c.req.query('requestId');
    if (!requestId || typeof requestId !== 'string' || requestId.trim() === '') {
      return errorResponse(c, 400, ERROR_CODES.VALIDATION_ERROR);
    }

    const path = c.req.path;
    if (requestId.includes('\u0000') || path.includes('\u0000')) {
      return errorResponse(c, 400, ERROR_CODES.VALIDATION_ERROR);
    }

    const route = routeKey(c.req.method, path);

    // Claim the request id with a placeholder row instead of holding a database connection or lock
    // while the request runs: the first request inserts it; a repeat that arrives meanwhile waits
    // (backing off) for the final answer and gets that one. If the first request fails and releases
    // its claim, the waiting repeats go back to claiming and one of them runs.
    const deadline = Date.now() + (options.waitMs ?? WAIT_MS);
    let delay = POLL_MIN_MS;
    for (;;) {
      if (await tryClaim(db, requestId, route)) return runClaimed(c, next, db, requestId, route, logger, options.waitMs);

      const row = await readRow(db, requestId);
      if (row && row.status !== PENDING_STATUS) {
        const opened = await openStoredReply(db, row, route);
        if (opened.kind === 'reply') {
          return replayReply(c, opened.status, opened.body);
        }
        // Another route's id, or a reply that can no longer be read: never run the mutation again.
        return opened.kind === 'pending' ? inProgress(c) : errorResponse(c, 409, ERROR_CODES.CONFLICT);
      }
      if (Date.now() >= deadline) return inProgress(c);
      await sleep(row ? delay : POLL_MIN_MS);
      if (row) delay = Math.min(delay * 1.5, POLL_MAX_MS);
    }
  };
}

async function runClaimed(
  c: Context,
  next: () => Promise<void>,
  db: Db,
  requestId: string,
  route: string,
  logger: Logger,
  waitMs?: number,
): Promise<Response | void> {
  c.set('requestId', requestId);
  c.set('idempotencyService', createIdempotencyService(db, { ownClaim: requestId, waitMs }));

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
  if (status < 200 || status >= 500) {
    // 5xx is never stored, so the same request id can be retried.
    await release();
    return;
  }

  // Read the reply once and answer with a fresh copy, never `c.res.clone()` (#1174). Node's fetch
  // registers a cloned Response for clean-up; a middleware that sets a header after the answer exists
  // (`c.header()`, or a later `c.res =`) makes Hono move the original's body into a new Response, and
  // when the original object is garbage-collected the clean-up cancels that shared body: the caller got
  // "Body has already been read".
  const original = c.res;
  const textBody = await original.text();
  // A status that must have no body (204, 304) keeps none: `new Response('', { status: 204 })` throws.
  c.res = new Response(original.body === null ? null : textBody, {
    status: original.status,
    statusText: original.statusText,
    headers: original.headers,
  });
  let failure: unknown;
  for (let attempt = 1; attempt <= SAVE_ATTEMPTS; attempt += 1) {
    try {
      await storeReply(db, requestId, route, status, textBody);
      return;
    } catch (err) {
      failure = err;
      if (attempt < SAVE_ATTEMPTS) await sleep(100 * attempt);
    }
  }
  // #1542: without a line nobody could tell why a repeat answers "in progress". The code only: a database error
  // quotes the values it failed on, and the reply holds players.
  logger.warn('idempotency reply not saved', { code: errorCode(failure) ?? errorClass(failure), status });
  // The save failed: after a 2xx the claim stays (the mutation happened; a repeat answers "in
  // progress" until the claim is pruned, instead of running it again). A 4xx changed nothing.
  if (status >= 400) await release();
}

/**
 * Routes whose SUCCESSFUL replies can never hold a player (a tap's 2xx reply is match state only),
 * so `clearRepliesMentioning` does not open them: with a tournament of taps there are many. A 409 tap
 * reply is {code, match} and carries playerAId, playerBId and winnerId, so it is still opened. Each
 * entry is a route ending; add one only if its successful reply has no player id or name.
 */
export const ROUTE_ENDINGS_WITHOUT_PLAYERS = ['/tap', '/timeout/start', '/timeout/cancel', '/timeout/remove'] as const;

/**
 * Clears every stored reply (at most REPLY_RETENTION_MS old, since older ones are pruned) that
 * mentions `playerId`: each reply is opened, and one that holds the id gets a body of
 * `{"cleared":true}`, sealed again. The row stays, so its request id still answers and is never
 * run twice. Needed because the stored replies are encrypted, so SQL cannot search them. Used by
 * the merge of two players (#348) and by "delete this player" (#372). Runs on `db`, which may be a
 * transaction. A row that cannot be opened is left alone and counted as `unreadable`.
 */

export async function clearRepliesMentioning(
  db: Db,
  playerId: string,
  now: Date = new Date(),
): Promise<{ cleared: number; unreadable: number }> {
  return clearRepliesMentioningAny(db, [playerId], now);
}

/**
 * As `clearRepliesMentioning`, for many needles at once: each stored reply is opened once and cleared
 * when it holds any of them (case-insensitive). Used by the removal of age, sex, phone and email after
 * the event (PRV-003, #438), which clears the replies of every player of a tournament in one pass.
 */
export async function clearRepliesMentioningAny(
  db: Db,
  needlesIn: readonly string[],
  now: Date = new Date(),
): Promise<{ cleared: number; unreadable: number }> {
  const needles = [...new Set(needlesIn.map((n) => n.trim().toLowerCase()).filter((n) => n !== ''))];
  if (needles.length === 0) return { cleared: 0, unreadable: 0 };
  const rows = await db
    .select()
    .from(idempotencyRequests)
    .where(
      and(
        not(eq(idempotencyRequests.status, PENDING_STATUS)),
        gte(idempotencyRequests.createdAt, new Date(now.getTime() - REPLY_RETENTION_MS)),
        // skip the successful replies of those routes only (a 4xx reply of a tap can hold a player id)
        ...ROUTE_ENDINGS_WITHOUT_PLAYERS.map((ending) => sql`not (${idempotencyRequests.route} like ${`%${ending}`} and ${idempotencyRequests.status} < 400)`),
      ),
    );
  const key = replyKey(); // derived once for all rows
  let cleared = 0;
  let unreadable = 0;
  for (const row of rows) {
    let text: string | null;
    if (row.responseBody.startsWith(ENCRYPTED_PREFIX)) {
      const plain = decryptReply(replyAad(row.requestId, row.route, row.status), row.responseBody, key);
      text = plain === null ? null : (JSON.parse(plain) as Envelope).body;
    } else {
      text = row.responseBody;
    }
    if (text === null) {
      unreadable += 1;
      continue;
    }
    const lower = text.toLowerCase();
    if (!needles.some((needle) => lower.includes(needle))) continue;
    await db
      .update(idempotencyRequests)
      .set({ responseBody: sealReply(row.requestId, row.route, row.status, '{"cleared":true}') })
      .where(eq(idempotencyRequests.requestId, row.requestId));
    cleared += 1;
  }
  return { cleared, unreadable };
}

/** Statuses whose answer must have no body: a `Response` built with one throws (#1190). */
const BODILESS_STATUSES = new Set([204, 205, 304]);

/**
 * Sends a stored reply again, marked as a replay. A bodiless status (204, 205, 304) is answered with
 * no body, as the first answer was; `c.json()` would give it one and the replay would answer 500.
 */
function replayReply(c: Context, status: number, body: unknown): Response {
  c.header('X-Idempotent-Replay', 'true');
  if (BODILESS_STATUSES.has(status)) return c.body(null, status as Parameters<Context['body']>[1]);
  return c.json(body as never, status as Parameters<Context['json']>[1]);
}

/**
 * Answers a repeated request id from its stored reply before any limiter runs, so a replay uses up
 * nothing (PLT-004 AC1). A new id, or one still running (a claim), falls through and is counted.
 * An id first used on another route gets 409 CONFLICT and no data.
 */
export function createReplayMiddleware(db: Db): MiddlewareHandler {
  return async (c: Context, next) => {
    const requestId = c.req.header('x-request-id') || c.req.query('requestId');
    if (requestId && requestId.trim() !== '') {
      // The same NUL refusal as the claim middleware: Postgres cannot store it in a text key.
      if (requestId.includes('\u0000')) {
        return errorResponse(c, 400, ERROR_CODES.VALIDATION_ERROR);
      }
      const row = await readRow(db, requestId);
      if (row && row.status !== PENDING_STATUS) {
        const opened = await openStoredReply(db, row, routeKey(c.req.method, c.req.path));
        if (opened.kind === 'reply') {
          return replayReply(c, opened.status, opened.body);
        }
        if (opened.kind === 'other-route') {
          return errorResponse(c, 409, ERROR_CODES.CONFLICT);
        }
      }
    }
    await next();
  };
}
