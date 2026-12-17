import { eq } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import type { Db } from '../../lib/db.js';
import { ERROR_CODES, errorResponse } from '../../lib/errors.js';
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
 * Answers a repeated request id before anything else runs (so it uses up no rate limit). Only the
 * stored answer of the SAME route is replayed; an id first used on another route gets 409 CONFLICT
 * and no stored data. A new id falls through.
 */
export function createReplayMiddleware(db: Db): MiddlewareHandler {
  return async (c: Context, next) => {
    const requestId = c.req.header('x-request-id') || c.req.query('requestId');
    if (requestId && requestId.trim() !== '') {
      const [stored] = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, requestId)).limit(1);
      if (stored) {
        if (stored.route !== c.req.path) {
          return errorResponse(c, 409, ERROR_CODES.CONFLICT);
        }
        c.header('X-Idempotent-Replay', 'true');
        return c.json(JSON.parse(stored.responseBody), stored.status as Parameters<Context['json']>[1]);
      }
    }
    await next();
  };
}
