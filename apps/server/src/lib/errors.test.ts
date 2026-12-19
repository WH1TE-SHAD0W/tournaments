import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { describe, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../app.js';
import {
  AppError,
  ERROR_CODES,
  type ErrorCode,
  type ErrorHttpStatus,
  errorResponse,
  registerErrorHandlers,
} from './errors.js';

function createTestApp() {
  const app = new Hono();

  app.post('/validate', async (c) => {
    const schema = z.object({
      player: z.object({
        name: z.string().min(1),
        age: z.number().int().min(4).max(100),
      }),
      entries: z
        .array(
          z.object({
            division: z.string().min(1),
          }),
        )
        .min(1),
    });

    const body = await c.req.json();
    schema.parse(body);
    return c.json({ ok: true }, 200);
  });

  app.post('/validate-root', async (c) => {
    const schema = z.string().min(3);
    const body = await c.req.json();
    schema.parse(body);
    return c.json({ ok: true }, 200);
  });

  app.get('/app-error/:status', (c) => {
    const statusParam = Number(c.req.param('status')) as ErrorHttpStatus;
    const cases: Record<Exclude<ErrorHttpStatus, 500>, { code: ErrorCode; field?: string }> = {
      400: { code: ERROR_CODES.VALIDATION_ERROR, field: 'age' },
      401: { code: ERROR_CODES.UNAUTHORIZED },
      403: { code: ERROR_CODES.REGISTRATION_CLOSED },
      404: { code: ERROR_CODES.NOT_FOUND },
      409: { code: ERROR_CODES.MATCH_ALREADY_LIVE },
      422: { code: ERROR_CODES.DIPLOMA_SLOT_NOT_FOUND, field: 'place1' },
      429: { code: ERROR_CODES.RATE_LIMITED },
      503: { code: ERROR_CODES.SERVER_BUSY },
    };

    const spec = cases[statusParam as Exclude<ErrorHttpStatus, 500>];
    throw new AppError(statusParam, spec.code, spec.field);
  });

  app.get('/helper-error', (c) => errorResponse(c, 409, ERROR_CODES.STALE_VERSION, 'version'));

  app.get('/boom', () => {
    const err = new Error('Database failed while loading Jozef Horváth with secret token tok_123');
    err.stack = 'Error: secret stack\n    at secretHandler (src/secret.ts:42:7)';
    throw err;
  });

  app.get('/boom-typeerror', () => {
    const err = new TypeError('Unexpected null for Mária Kováčová');
    err.stack = 'TypeError: secret\n    at internalFn (src/db.ts:10:3)';
    throw err;
  });

  const sub = new Hono()
    .get('/sub-boom', () => {
      throw new Error('sub-router secret error');
    })
    .post('/sub-validate', async (c) => {
      const schema = z.object({ pin: z.string().length(4) });
      schema.parse(await c.req.json());
      return c.json({ ok: true }, 200);
    });
  app.route('/sub', sub);

  return registerErrorHandlers(app);
}

describe('server error codes and Hono error handlers', () => {
  it('PLT-001 AC1: zod validation errors return 400 with code and nested field without echoing input', async () => {
    const app = createTestApp();
    const secretInvalidName = 'Jozef Horváth INVALID_SECRET_VALUE';

    const res = await app.request('/validate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        player: { name: secretInvalidName, age: 'not-a-number' },
        entries: [{ division: 'Muži' }],
      }),
    });

    assert.equal(res.status, 400);
    const rawBody = await res.text();
    const parsed = JSON.parse(rawBody);

    assert.deepEqual(parsed, {
      code: ERROR_CODES.VALIDATION_ERROR,
      field: 'player.age',
    });
    assert.equal(rawBody.includes('not-a-number'), false);
    assert.equal(rawBody.includes(secretInvalidName), false);
    assert.equal(rawBody.includes('expected number'), false);
  });

  it('PLT-001 AC1: zod array index path joins with dots and root validation omits field', async () => {
    const app = createTestApp();

    const arrayRes = await app.request('/validate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        player: { name: 'Peter Novák', age: 25 },
        entries: [{ division: '' }],
      }),
    });

    assert.equal(arrayRes.status, 400);
    assert.deepEqual(await arrayRes.json(), {
      code: ERROR_CODES.VALIDATION_ERROR,
      field: 'entries.0.division',
    });

    const rootRes = await app.request('/validate-root', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify('ab'),
    });

    assert.equal(rootRes.status, 400);
    const rootJson = await rootRes.json();
    assert.deepEqual(rootJson, {
      code: ERROR_CODES.VALIDATION_ERROR,
    });
    assert.equal(Object.hasOwn(rootJson, 'field'), false);
  });

  it('I18N-001 AC3: 400, 401, 403, 404, 409, 422 and 429 responses return { code, field? } without prose', async () => {
    const app = createTestApp();

    const expected: Array<{
      status: Exclude<ErrorHttpStatus, 500>;
      body: { code: ErrorCode; field?: string };
    }> = [
      { status: 400, body: { code: ERROR_CODES.VALIDATION_ERROR, field: 'age' } },
      { status: 401, body: { code: ERROR_CODES.UNAUTHORIZED } },
      { status: 403, body: { code: ERROR_CODES.REGISTRATION_CLOSED } },
      { status: 404, body: { code: ERROR_CODES.NOT_FOUND } },
      { status: 409, body: { code: ERROR_CODES.MATCH_ALREADY_LIVE } },
      { status: 429, body: { code: ERROR_CODES.RATE_LIMITED } },
    ];

    for (const entry of expected) {
      const res = await app.request(`/app-error/${entry.status}`);
      assert.equal(res.status, entry.status);
      const json = await res.json();
      assert.deepEqual(json, entry.body);
      assert.deepEqual(Object.keys(json).sort(), entry.body.field ? ['code', 'field'] : ['code']);
    }

    const helperRes = await app.request('/helper-error');
    assert.equal(helperRes.status, 409);
    assert.deepEqual(await helperRes.json(), {
      code: ERROR_CODES.STALE_VERSION,
      field: 'version',
    });

    const notFoundRes = await app.request('/missing-route');
    assert.equal(notFoundRes.status, 404);
    assert.deepEqual(await notFoundRes.json(), {
      code: ERROR_CODES.NOT_FOUND,
    });

    const prodApp = createApp({ staticDir: '__nonexistent_static_dir__' });
    for (const path of ['/api', '/api/does-not-exist', '/unknown-page']) {
      const res = await prodApp.request(path);
      assert.equal(res.status, 404);
      assert.deepEqual(await res.json(), { code: ERROR_CODES.NOT_FOUND });
    }
  });

  it('I18N-001 AC3: unknown errors return 500 with INTERNAL_ERROR code only and hide stack traces or messages', async () => {
    const app = createTestApp();

    for (const path of ['/boom', '/boom-typeerror', '/sub/sub-boom']) {
      const res = await app.request(path);
      assert.equal(res.status, 500);
      const rawBody = await res.text();
      const json = JSON.parse(rawBody);

      assert.deepEqual(json, { code: ERROR_CODES.INTERNAL_ERROR });
      assert.equal(rawBody.includes('Jozef Horváth'), false);
      assert.equal(rawBody.includes('Mária Kováčová'), false);
      assert.equal(rawBody.includes('tok_123'), false);
      assert.equal(rawBody.includes('secret stack'), false);
      assert.equal(rawBody.includes('secret.ts'), false);
      assert.equal(rawBody.includes('db.ts'), false);
      assert.equal(rawBody.includes('sub-router secret error'), false);
    }

    const subZodRes = await app.request('/sub/sub-validate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pin: '99' }),
    });
    assert.equal(subZodRes.status, 400);
    assert.deepEqual(await subZodRes.json(), {
      code: ERROR_CODES.VALIDATION_ERROR,
      field: 'pin',
    });
  });
});
