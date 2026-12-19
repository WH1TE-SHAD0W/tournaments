import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { describe, it } from 'vitest';
import { z } from 'zod';
import { ERROR_CODES, registerErrorHandlers } from './errors.js';
import { validateRequest, validBody, validQuery } from './validator.js';

describe('validateRequest middleware (PLT-001 AC1)', () => {
  const app = new Hono()
    .post(
      '/test-body',
      validateRequest({
        body: z.object({
          player: z.object({
            name: z.string().min(1),
            age: z.number().int().min(4),
          }),
        }),
      }),
      (c) => c.json({ ok: true }, 200),
    )
    .get(
      '/test-query',
      validateRequest({
        query: z.object({
          limit: z.string().regex(/^\d+$/),
        }),
      }),
      (c) => c.json({ ok: true }, 200),
    )
    .get(
      '/test-param/:id',
      validateRequest({
        param: z.object({
          id: z.string().uuid(),
        }),
      }),
      (c) => c.json({ ok: true }, 200),
    );

  it('PLT-001 AC1: validates body successfully and rejects invalid body with 400, code, field path, and no input echoing', async () => {
    const secretInput = 'Jozef Horváth SECRET_VAL_999';

    const validRes = await app.request('/test-body', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ player: { name: 'Peter Novák', age: 25 } }),
    });
    assert.equal(validRes.status, 200);

    const invalidRes = await app.request('/test-body', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ player: { name: secretInput, age: 'not-an-age' } }),
    });
    assert.equal(invalidRes.status, 400);
    const rawBody = await invalidRes.text();
    const json = JSON.parse(rawBody);

    assert.deepEqual(json, {
      code: ERROR_CODES.VALIDATION_ERROR,
      field: 'player.age',
    });
    assert.equal(rawBody.includes(secretInput), false);
    assert.equal(rawBody.includes('not-an-age'), false);
  });

  it('PLT-001 AC1: validates query parameters successfully and reports failing field path', async () => {
    const validRes = await app.request('/test-query?limit=10');
    assert.equal(validRes.status, 200);

    const invalidRes = await app.request('/test-query?limit=abc');
    assert.equal(invalidRes.status, 400);
    const json = await invalidRes.json();
    assert.deepEqual(json, {
      code: ERROR_CODES.VALIDATION_ERROR,
      field: 'limit',
    });
  });

  it('PLT-001 AC1: validates route parameters successfully and reports failing field path', async () => {
    const validRes = await app.request('/test-param/123e4567-e89b-12d3-a456-426614174000');
    assert.equal(validRes.status, 200);

    const invalidRes = await app.request('/test-param/not-a-uuid');
    assert.equal(invalidRes.status, 400);
    const json = await invalidRes.json();
    assert.deepEqual(json, {
      code: ERROR_CODES.VALIDATION_ERROR,
      field: 'id',
    });
  });

  describe('the route reads the validated value (#1191)', () => {
    const bodySchema = z.object({ name: z.string().trim().min(1), note: z.string().optional() });
    const optionalSchema = z.object({ note: z.string().optional() });
    const querySchema = z.object({ limit: z.coerce.number().int().optional() });
    const seen: unknown[] = [];
    const routes = registerErrorHandlers(
      new Hono()
        .post('/body', validateRequest({ body: bodySchema }), (c) => {
          seen.push(validBody(c, bodySchema));
          return c.json({ ok: true }, 200);
        })
        .post('/optional', validateRequest({ body: optionalSchema }), (c) => {
          seen.push(validBody(c, optionalSchema));
          return c.json({ ok: true }, 200);
        })
        .get('/query', validateRequest({ query: querySchema }), (c) => {
          seen.push(validQuery(c, querySchema));
          return c.json({ ok: true }, 200);
        })
        .post('/unvalidated', (c) => {
          seen.push(validBody(c, bodySchema));
          return c.json({ ok: true }, 200);
        }),
    );
    const post = (path: string, body: string | URLSearchParams, contentType?: string) =>
      routes.request(path, { method: 'POST', headers: contentType ? { 'content-type': contentType } : {}, body });

    it('PLT-001 AC1: the body the route reads is the parsed one: trimmed, unknown keys stripped', async () => {
      seen.length = 0;
      const res = await post('/body', JSON.stringify({ name: '  Peter Novák  ', extra: 'x' }), 'application/json');
      assert.equal(res.status, 200);
      assert.deepEqual(seen, [{ name: 'Peter Novák' }]);
    });

    it('PLT-001 AC1: the query the route reads is the parsed one (coerced)', async () => {
      seen.length = 0;
      assert.equal((await routes.request('/query?limit=7')).status, 200);
      assert.deepEqual(seen, [{ limit: 7 }]);
    });

    it('PLT-001 AC1: malformed JSON answers 400 VALIDATION_ERROR and never reaches the route', async () => {
      seen.length = 0;
      const res = await post('/optional', '{"note": ', 'application/json');
      assert.equal(res.status, 400);
      assert.deepEqual(await res.json(), { code: ERROR_CODES.VALIDATION_ERROR });
      assert.equal(seen.length, 0);
    });

    it('PLT-001 AC1: a form or empty body that passes the schema as a form answers 400, never 500', async () => {
      seen.length = 0;
      const form = await post('/optional', new URLSearchParams({ note: 'a' }));
      assert.equal(form.status, 400);
      assert.deepEqual(await form.json(), { code: ERROR_CODES.VALIDATION_ERROR });
      const empty = await routes.request('/optional', { method: 'POST' });
      assert.equal(empty.status, 400);
      assert.equal(seen.length, 0);
    });

    it('PLT-001 AC1: a JSON body sent without a JSON content type is still checked against the schema', async () => {
      seen.length = 0;
      const valid = await post('/optional', JSON.stringify({ note: 'poznámka' }), 'text/plain');
      assert.equal(valid.status, 200);
      assert.deepEqual(seen, [{ note: 'poznámka' }]);
      const invalid = await post('/optional', JSON.stringify({ note: 5 }), 'text/plain');
      assert.equal(invalid.status, 400);
      assert.deepEqual(await invalid.json(), { code: ERROR_CODES.VALIDATION_ERROR, field: 'note' });
      // A schema with a required field still fails as a form first, as before.
      assert.equal((await post('/body', JSON.stringify({ name: 'Ján' }), 'text/plain')).status, 400);
    });

    it('PLT-001 AC1: reading a body no validator parsed is a programming error (500), never raw input', async () => {
      const res = await post('/unvalidated', JSON.stringify({ name: 'Ján' }), 'application/json');
      assert.equal(res.status, 500);
    });
  });
});
