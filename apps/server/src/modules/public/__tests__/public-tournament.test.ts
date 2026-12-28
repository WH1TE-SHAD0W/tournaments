import { describe, it, expect, expectTypeOf } from 'vitest';
import { Hono } from 'hono';
import { hc } from 'hono/client';
import type { InferResponseType } from 'hono/client';
import { z } from 'zod';
import { createLogger, createLogReporter } from '../../../lib/logger.js';
import { createPublicRouter, publicRoute } from '../respond.js';
import { validateRequest } from '../../../lib/validator.js';
import { AppError, ERROR_CODES } from '../../../lib/errors.js';
import { count, eq } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { registerErrorHandlers } from '../../../lib/errors.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { createPublicRoutes } from '../routes.js';
import { publicTournamentSchema, type PublicTournament } from '../schemas.js';
import { expectPublicResponse } from './public-fields.js';

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];
const URL = '/api/public/tournament';

function appFor(db: Db) {
  const app = new Hono().route('/api/public', createPublicRoutes(db));
  registerErrorHandlers(app);
  return app;
}

async function seed(db: Db) {
  await db.insert(tournaments).values({ id: 'current',
    name: 'Rally — Slovenský pohár', date: '2026-12-29', venue: 'Bratislava', status: 'Running',
    settings: '{"secretSetting":true}', registrationKeyHash: 'reg-hash-secret', refereePinHash: 'pin-hash-secret', pinVersion: 7,
  });
  await db.insert(divisions).values([
    { id: 'd-ch', tournamentId: 'current', name: 'Chlapci', stage: 'playoffs', minAge: 5, maxAge: 17, sexRule: 'male' },
    { id: 'd-h', tournamentId: 'current', name: 'Hudáci', stage: 'pool' },
    { id: 'd-c', tournamentId: 'current', name: 'Cyrilovci', stage: 'group_stage' },
  ]);
}

describe('PLT-002 public tournament summary', () => {
  it('PLT-002 AC1: returns name, date, venue and the divisions with their stages, in Slovak order, without any login', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const res = await appFor(db).request(URL);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        name: 'Rally — Slovenský pohár',
        date: '2026-12-29',
        venue: 'Bratislava',
        divisions: [
          { id: 'd-c', name: 'Cyrilovci', stage: 'group_stage' },
          { id: 'd-h', name: 'Hudáci', stage: 'pool' },
          { id: 'd-ch', name: 'Chlapci', stage: 'playoffs' },
        ],
        tvTimeoutIcon: true,
        registrationOpen: true,
        registerCheck: true,
        support: null,
        anyCompleted: false,
      });
      expect(res.headers.get('cache-control')).toBe('no-store');
    } finally {
      await cleanup();
    }
  });

  it('SCO-009 AC6 & ADM-002 AC1: the TV timeout icon is on when the setting is absent and off once the admin turns it off', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      expect(((await (await appFor(db).request(URL)).json()) as { tvTimeoutIcon: boolean }).tvTimeoutIcon).toBe(true);
      await db.update(tournaments).set({ settings: '{"tvTimeoutIcon":false}' }).where(eq(tournaments.id, 'current'));
      expect(((await (await appFor(db).request(URL)).json()) as { tvTimeoutIcon: boolean }).tvTimeoutIcon).toBe(false);
    } finally {
      await cleanup();
    }
  });

  it('REG-001 AC6: the summary says whether the registration window is open, a yes or no only, never the stored value', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const open = await (await appFor(db).request(URL)).text();
      expect((JSON.parse(open) as { registrationOpen: unknown }).registrationOpen).toBe(true);
      expect(open).not.toContain('reg-hash-secret');
      await db.update(tournaments).set({ registrationKeyHash: null }).where(eq(tournaments.id, 'current'));
      const closed = (await (await appFor(db).request(URL)).json()) as { registrationOpen: unknown };
      expect(closed.registrationOpen).toBe(false);
    } finally {
      await cleanup();
    }
  });

  it('PLT-002 AC2: answers 404 NOT_FOUND and writes nothing when no tournament exists', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const app = appFor(db);
      const res = await app.request(URL);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ code: 'NOT_FOUND' });
      expect(res.headers.get('cache-control')).toBe('no-store');
      await app.request(URL);
      expect((await db.select({ n: count() }).from(tournaments))[0]?.n).toBe(0);
      expect((await db.select({ n: count() }).from(divisions))[0]?.n).toBe(0);
    } finally {
      await cleanup();
    }
  });

  it('DET-009 AC1, PRV-002 AC2: the summary says yes while the check against the SSTZ register is on (the default) and no while it is off', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const read = async () => ((await (await appFor(db).request(URL)).json()) as { registerCheck: unknown }).registerCheck;
      expect(await read()).toBe(true);
      await db.update(tournaments).set({ detectionOn: false });
      expect(await read()).toBe(false);
    } finally {
      await cleanup();
    }
  });

  it('PRV-001 AC2: the response holds only the public fields, never settings, key or PIN data, or division rules', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seed(db);
      const res = await appFor(db).request(URL);
      const text = await res.text();
      const body: unknown = JSON.parse(text);
      expectPublicResponse(body, publicTournamentSchema);
      for (const secret of ['reg-hash-secret', 'pin-hash-secret', 'secretSetting', 'pinVersion', 'minAge', 'sexRule', 'status']) {
        expect(text).not.toContain(secret);
      }
      expect(Object.keys(body as object).sort()).toEqual(['anyCompleted', 'date', 'divisions', 'name', 'registerCheck', 'registrationOpen', 'support', 'tvTimeoutIcon', 'venue']);
    } finally {
      await cleanup();
    }
  });

  it('PRV-001 AC2: the field check fails on an unknown field and on a private-looking key', () => {
    const ok = { name: 'a', date: 'b', venue: 'c', divisions: [], tvTimeoutIcon: true, registrationOpen: false, registerCheck: true, support: null, anyCompleted: false };
    expect(() => expectPublicResponse({ ...ok, settings: {} }, publicTournamentSchema)).toThrow();
    expect(() => expectPublicResponse({ ...ok, divisions: [{ id: 'x', name: 'y', stage: 'pool', age: 3 }] }, publicTournamentSchema)).toThrow();
    expect(() => expectPublicResponse(ok, publicTournamentSchema)).not.toThrow();
  });

  it('PLT-006 AC1 / PLT-002 AC2: a failure behind the shared wrapper answers 500 and is logged and reported once by the shared handler, with codes and paths but no values', async () => {
    const lines: string[] = [];
    const logReporter = createLogReporter(createLogger((line) => lines.push(line)));
    const reported: unknown[] = [];
    const schema = z.strictObject({ name: z.string() });
    const app = registerErrorHandlers(
      new Hono().route(
        '/',
        createPublicRouter()
          .get('/bad', publicRoute(schema, async () => ({ name: 'Ján Mrkvička', age: 31 }) as never))
          .get('/boom', publicRoute(schema, async () => { throw new TypeError('row Žofia Kováčová zofia@example.test'); }))
          .get('/zod', publicRoute(schema, async () => { schema.parse({ name: 7 }); return { name: 'x' }; }))
          .get('/app-error', publicRoute(schema, async () => { throw new AppError(409, ERROR_CODES.CONFLICT, 'name'); }))
          .get('/none', publicRoute(schema, async () => null))
          .get('/ok', publicRoute(schema, async () => ({ name: 'Eva Hudáková' }))),
      ),
      { report: (err, c) => { reported.push(err); logReporter(err, c); } },
    );
    for (const path of ['/bad', '/boom', '/zod']) {
      const res = await app.request(`${path}?token=test-token-not-real`);
      expect(res.status, path).toBe(500);
      expect(await res.json()).toEqual({ code: 'INTERNAL_ERROR' });
      expect(res.headers.get('cache-control')).toBe('no-store');
    }
    const conflict = await app.request('/app-error');
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toEqual({ code: 'CONFLICT', field: 'name' });
    expect(conflict.headers.get('cache-control')).toBe('no-store');
    const none = await app.request('/none');
    expect(none.status).toBe(404);
    expect(none.headers.get('cache-control')).toBe('no-store');
    const ok = await app.request('/ok');
    expect(ok.status).toBe(200);
    expect(ok.headers.get('cache-control')).toBe('no-store');

    expect(reported).toHaveLength(3);
    // `at` is a place in the code (#1540): a file, a line and a column, whose digits are no leak.
    const at = expect.stringMatching(/^\/[\w./-]+\.ts:\d+:\d+$/) as unknown;
    const entry = { ts: expect.any(String), at, level: 'error', msg: 'unexpected error', method: 'GET' };
    expect(lines.map((line) => JSON.parse(line) as unknown)).toEqual([
      { ...entry, path: '/bad', error: 'PublicAnswerError', issues: [{ code: 'unrecognized_keys', path: '' }] },
      { ...entry, path: '/boom', error: 'TypeError' },
      { ...entry, path: '/zod', error: 'PublicAnswerError', issues: [{ code: 'invalid_type', path: 'name' }] },
    ]);
    const logged = lines.join('\n').replace(/"(?:ts|at)":"[^"]*"/g, '');
    for (const leak of ['Ján', 'Mrkvička', 'Žofia', 'zofia', 'example.test', '31', 'age', 'test-token-not-real']) {
      expect(logged).not.toContain(leak);
    }
  });

  it('PLT-002 AC2: a 400 from validateRequest on a public router also carries no-store', async () => {
    const app = createPublicRouter().get(
      '/q',
      validateRequest({ query: z.object({ n: z.coerce.number().int() }) }),
      publicRoute(z.strictObject({ ok: z.boolean() }), async () => ({ ok: true })),
    );
    const res = await app.request('/q?n=abc');
    expect(res.status).toBe(400);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('PLT-001 AC5: the typed RPC client infers the public tournament response type from the wrapper', () => {
    type Routes = ReturnType<typeof createPublicRoutes>;
    type Client = ReturnType<typeof hc<Routes>>;
    type Ok = InferResponseType<Client['tournament']['$get'], 200>;
    expectTypeOf<Ok>().toEqualTypeOf<PublicTournament>();
    expectTypeOf<Ok>().not.toBeAny();
    expectTypeOf<Ok>().not.toEqualTypeOf<Record<string, never>>();
    expectTypeOf<Ok['divisions'][number]['stage']>().toEqualTypeOf<PublicTournament['divisions'][number]['stage']>();
  });
});
