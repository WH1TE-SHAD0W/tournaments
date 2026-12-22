import { Hono, type Context } from 'hono';
import type { z, ZodType } from 'zod';
import { AppError, ERROR_CODES, errorResponse } from '../../lib/errors.js';
import { createLogger, type Logger } from '../../lib/logger.js';

/**
 * Router for public read endpoints: every answer, including a 400 from `validateRequest`,
 * carries `Cache-Control: no-store`, so a screen that reloads after a live event never reads a
 * stale copy. A route whose spec allows caching sets its own header on a good answer (the sponsors, SPN-004, SPN-005). Build every public router with this, never with `new Hono()`.
 */
export function createPublicRouter() {
  return new Hono().use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });
}

/**
 * Shared wrapper for every public read route (PLT-002, PRV-001 AC2). The handler returns the
 * response built from an explicit allow-list (or `null` for 404); the wrapper then
 * - re-validates the body against the strict public schema before sending,
 * - passes an `AppError` through with its own status and code,
 * - on a failed validation or any other error logs one fixed message (issue codes and paths only,
 *   never values) and answers 500 INTERNAL_ERROR.
 * A new endpoint is therefore safe without its own try/catch. There is deliberately no `Handler`
 * return type: the response type must stay inferable for the typed RPC client (PLT-001 AC5).
 */
export function publicRoute<S extends ZodType>(
  schema: S,
  build: (c: Context) => Promise<z.input<S> | null>,
  logger: Logger = createLogger(),
) {
  return async (c: Context) => {
    let body: z.input<S> | null;
    try {
      body = await build(c);
    } catch (err) {
      if (err instanceof AppError) {
        return errorResponse(c, err.status, err.code, err.field);
      }
      logger.error('public route failed');
      return errorResponse(c, 500, ERROR_CODES.INTERNAL_ERROR);
    }
    if (body === null) {
      return errorResponse(c, 404, ERROR_CODES.NOT_FOUND);
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      logger.error('public response failed its schema', {
        issues: parsed.error.issues.map((i) => ({ code: i.code, path: i.path.join('.') })),
      });
      return errorResponse(c, 500, ERROR_CODES.INTERNAL_ERROR);
    }
    return c.json(parsed.data as z.output<S>);
  };
}
