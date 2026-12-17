import { eq } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES, errorResponse } from '../../lib/errors.js';
import { idempotencyRequests } from './schema.js';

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
        const record = existing[0];
        let parsedBody: unknown;
        try {
          parsedBody = JSON.parse(record.responseBody);
        } catch {
          parsedBody = record.responseBody;
        }
        return {
          status: record.status,
          body: parsedBody,
          replayed: true,
        };
      }

      const result = await executeMutation();
      const responseBodyStr = typeof result.body === 'string' ? result.body : JSON.stringify(result.body);

      await txDb.insert(idempotencyRequests).values({
        requestId,
        route,
        status: result.status,
        responseBody: responseBodyStr,
      });

      return {
        status: result.status,
        body: result.body,
        replayed: false,
      };
    },
  };
}

export function createIdempotencyMiddleware(db: Db): MiddlewareHandler {
  const service = createIdempotencyService(db);
  return async (c: Context, next) => {
    const requestId = c.req.header('x-request-id') || c.req.query('requestId');
    if (!requestId || typeof requestId !== 'string' || requestId.trim() === '') {
      return errorResponse(c, 400, ERROR_CODES.VALIDATION_ERROR);
    }

    const route = c.req.path;
    const existing = await db
      .select()
      .from(idempotencyRequests)
      .where(eq(idempotencyRequests.requestId, requestId))
      .limit(1);

    if (existing.length > 0) {
      const record = existing[0];
      c.header('X-Idempotent-Replay', 'true');
      return c.json(JSON.parse(record.responseBody), record.status as Parameters<Context['json']>[1]);
    }

    c.set('requestId', requestId);
    c.set('idempotencyService', service);

    await next();

    const status = c.res.status;
    if (status >= 200 && status < 500) {
      try {
        const clonedRes = c.res.clone();
        const textBody = await clonedRes.text();
        await db
          .insert(idempotencyRequests)
          .values({
            requestId,
            route,
            status,
            responseBody: textBody,
          })
          .onConflictDoNothing();
      } catch (_err) {
        // Ignore duplicate concurrent insert
      }
    }
  };
}

/**
 * In-transaction idempotency for a mutation that must not run twice (import): finds the stored
 * reply of this request id and route, or runs `run` and stores its reply in the SAME transaction,
 * so a concurrent repeat that waits on the caller's lock finds it. An id first used on another
 * route is refused (409 CONFLICT). Call it after the caller's lock is taken.
 */
export async function replayOrStoreInTx<T>(
  tx: Db,
  requestId: string,
  route: string,
  run: () => Promise<{ status: number; body: T }>,
): Promise<{ status: number; body: T; replayed: boolean }> {
  const [stored] = await tx.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, requestId)).limit(1);
  if (stored) {
    if (stored.route !== route) throw new AppError(409, ERROR_CODES.CONFLICT);
    return { status: stored.status, body: JSON.parse(stored.responseBody) as T, replayed: true };
  }
  const result = await run();
  await tx
    .insert(idempotencyRequests)
    .values({ requestId, route, status: result.status, responseBody: JSON.stringify(result.body) })
    .onConflictDoNothing();
  return { ...result, replayed: false };
}
