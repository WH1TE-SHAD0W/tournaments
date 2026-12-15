import type { Context, MiddlewareHandler } from 'hono';
import { ZodError, type ZodTypeAny } from 'zod';
import { ERROR_CODES, errorResponse } from './errors.js';

export type ValidationSchemas<
  TBody extends ZodTypeAny = ZodTypeAny,
  TQuery extends ZodTypeAny = ZodTypeAny,
  TParam extends ZodTypeAny = ZodTypeAny,
> = {
  body?: TBody;
  query?: TQuery;
  param?: TParam;
};

function extractZodField(err: ZodError): string | undefined {
  const firstIssue = err.issues[0];
  if (!firstIssue || firstIssue.path.length === 0) {
    return undefined;
  }
  return firstIssue.path.map((segment) => String(segment)).join('.');
}

/**
 * Validate request body, query parameters, and route parameters against Zod schemas.
 * Returns 400 with VALIDATION_ERROR and failing field path on failure, never echoing input values.
 */
export function validateRequest<
  TBody extends ZodTypeAny = ZodTypeAny,
  TQuery extends ZodTypeAny = ZodTypeAny,
  TParam extends ZodTypeAny = ZodTypeAny,
>(schemas: ValidationSchemas<TBody, TQuery, TParam>): MiddlewareHandler {
  return async (c: Context, next) => {
    try {
      if (schemas.body) {
        const contentType = c.req.header('content-type') || '';
        let rawBody: unknown;
        if (contentType.includes('application/json')) {
          try {
            rawBody = await c.req.json();
          } catch {
            return errorResponse(c, 400, ERROR_CODES.VALIDATION_ERROR);
          }
        } else {
          try {
            rawBody = await c.req.parseBody();
          } catch {
            rawBody = {};
          }
        }
        schemas.body.parse(rawBody);
      }

      if (schemas.query) {
        const rawQuery = c.req.query();
        schemas.query.parse(rawQuery);
      }

      if (schemas.param) {
        const rawParam = c.req.param();
        schemas.param.parse(rawParam);
      }
    } catch (err) {
      if (err instanceof ZodError) {
        return errorResponse(c, 400, ERROR_CODES.VALIDATION_ERROR, extractZodField(err));
      }
      return errorResponse(c, 400, ERROR_CODES.VALIDATION_ERROR);
    }

    return next();
  };
}
