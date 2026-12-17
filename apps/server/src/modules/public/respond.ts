import type { Context, Handler } from 'hono';
import type { z, ZodType } from 'zod';
import { ERROR_CODES, errorResponse } from '../../lib/errors.js';
import { createLogger, type Logger } from '../../lib/logger.js';

/**
 * Shared wrapper for every public read route (PLT-002, PRV-001 AC2). The handler returns the
 * response built from an explicit allow-list (or `null` for 404); the wrapper then
 * - always sends `Cache-Control: no-store`, so a screen that reloads after a live event never reads a stale copy,
 * - re-validates the body against the strict public schema before sending,
 * - on a failed validation or any thrown error logs one fixed message (no row data) and answers 500 INTERNAL_ERROR.
 * A new endpoint is therefore safe without its own try/catch.
 */
export function publicRoute<S extends ZodType>(
  schema: S,
  build: (c: Context) => Promise<z.input<S> | null>,
  logger: Logger = createLogger(),
): Handler {
  return async (c) => {
    c.header('Cache-Control', 'no-store');
    let body: z.input<S> | null;
    try {
      body = await build(c);
    } catch {
      logger.error('public route failed');
      return errorResponse(c, 500, ERROR_CODES.INTERNAL_ERROR);
    }
    if (body === null) {
      return errorResponse(c, 404, ERROR_CODES.NOT_FOUND);
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      logger.error('public response failed its schema');
      return errorResponse(c, 500, ERROR_CODES.INTERNAL_ERROR);
    }
    return c.json(parsed.data as z.output<S>);
  };
}
