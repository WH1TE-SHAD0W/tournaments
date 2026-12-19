import type { Context, MiddlewareHandler } from 'hono';
import { ZodError, type ZodTypeAny, type z } from 'zod';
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

type Part = 'body' | 'query' | 'param';

/** A parsed part of the request and the schema that parsed it (PLT-001 item 1, #1191). */
type Parsed = { schema: ZodTypeAny; value: unknown };

/**
 * The validated parts of each request, keyed by its context (one context per request, shared by every
 * middleware and sub-router). A WeakMap rather than `c.set`, so any route's `Env` typing works and nothing
 * outlives the request.
 */
const validated = new WeakMap<Context, Partial<Record<Part, Parsed>>>();

function extractZodField(err: ZodError): string | undefined {
  const firstIssue = err.issues[0];
  if (!firstIssue || firstIssue.path.length === 0) {
    return undefined;
  }
  return firstIssue.path.map((segment) => String(segment)).join('.');
}

class MalformedBodyError extends Error {}

/**
 * The body as the schema sees it. A JSON content type is parsed as JSON (malformed JSON is invalid input).
 * Any other content type is checked first as a form (an empty object when it is not a form), as before #1191;
 * if that passes, the body must also parse as JSON and pass the schema again, because the route reads the JSON
 * body: a form or empty body never reaches a route, so it can no longer answer 500.
 */
async function parseBody(c: Context, schema: ZodTypeAny): Promise<unknown> {
  const contentType = c.req.header('content-type') || '';
  if (contentType.includes('application/json')) {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      throw new MalformedBodyError();
    }
    return schema.parse(rawBody);
  }
  let formBody: unknown;
  try {
    formBody = await c.req.parseBody();
  } catch {
    formBody = {};
  }
  schema.parse(formBody);
  let jsonBody: unknown;
  try {
    jsonBody = await c.req.json();
  } catch {
    throw new MalformedBodyError();
  }
  return schema.parse(jsonBody);
}

/**
 * Validate request body, query parameters, and route parameters against Zod schemas.
 * Returns 400 with VALIDATION_ERROR and failing field path on failure, never echoing input values.
 * The parsed values are kept for the route, which reads them with `validBody` and `validQuery` (#1191).
 */
export function validateRequest<
  TBody extends ZodTypeAny = ZodTypeAny,
  TQuery extends ZodTypeAny = ZodTypeAny,
  TParam extends ZodTypeAny = ZodTypeAny,
>(schemas: ValidationSchemas<TBody, TQuery, TParam>): MiddlewareHandler {
  return async (c: Context, next) => {
    const parsed: Partial<Record<Part, Parsed>> = {};
    try {
      if (schemas.body) {
        parsed.body = { schema: schemas.body, value: await parseBody(c, schemas.body) };
      }

      if (schemas.query) {
        parsed.query = { schema: schemas.query, value: schemas.query.parse(c.req.query()) };
      }

      if (schemas.param) {
        parsed.param = { schema: schemas.param, value: schemas.param.parse(c.req.param()) };
      }
    } catch (err) {
      if (err instanceof ZodError) {
        return errorResponse(c, 400, ERROR_CODES.VALIDATION_ERROR, extractZodField(err));
      }
      return errorResponse(c, 400, ERROR_CODES.VALIDATION_ERROR);
    }

    // A route may chain several validators (a param first, the body later): each adds its parts.
    validated.set(c, { ...validated.get(c), ...parsed });
    return next();
  };
}

function validPart<T extends ZodTypeAny>(c: Context, part: Part, schema: T): z.output<T> {
  const entry = validated.get(c)?.[part];
  // A route that reads a part no validator parsed with this schema is a programming error, never input.
  if (!entry || entry.schema !== schema) {
    throw new Error(`no validated ${part} for this schema`);
  }
  return entry.value as z.output<T>;
}

/** The body `validateRequest({ body: schema })` parsed for this request (stripped, coerced, defaults set). */
export function validBody<T extends ZodTypeAny>(c: Context, schema: T): z.output<T> {
  return validPart(c, 'body', schema);
}

/** The query `validateRequest({ query: schema })` parsed for this request. */
export function validQuery<T extends ZodTypeAny>(c: Context, schema: T): z.output<T> {
  return validPart(c, 'query', schema);
}
