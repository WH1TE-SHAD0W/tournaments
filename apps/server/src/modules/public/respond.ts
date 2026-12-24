import { Hono, type Context } from 'hono';
import { ZodError, type z, type ZodType } from 'zod';
import { PublicAnswerError } from '../../lib/error-info.js';
import { ERROR_CODES, errorResponse } from '../../lib/errors.js';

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
 * response built from an explicit allow-list (or `null` for 404); the wrapper then re-validates the body against the
 * strict public schema before sending. It catches nothing but a `ZodError`: every failure reaches the shared handler
 * (`registerErrorHandlers`, #1538), which passes an `AppError` through, answers 503 when the database is away, and
 * otherwise answers 500 INTERNAL_ERROR and reports it once. A `ZodError` in here is a fault of ours, not of the
 * request, so it becomes a `PublicAnswerError` instead of the handler's 400.
 * A new endpoint is therefore safe without its own try/catch. There is deliberately no `Handler`
 * return type: the response type must stay inferable for the typed RPC client (PLT-001 AC5).
 */
export function publicRoute<S extends ZodType>(schema: S, build: (c: Context) => Promise<z.input<S> | null>) {
  return async (c: Context) => {
    try {
      const body = await build(c);
      if (body === null) {
        return errorResponse(c, 404, ERROR_CODES.NOT_FOUND);
      }
      return c.json(schema.parse(body) as z.output<S>);
    } catch (err) {
      throw err instanceof ZodError ? new PublicAnswerError(err) : err;
    }
  };
}
