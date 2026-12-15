import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { describe, it } from 'vitest';
import { z } from 'zod';
import { ERROR_CODES } from './errors.js';
import { validateRequest } from './validator.js';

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
});
