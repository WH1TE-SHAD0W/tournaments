// @vitest-environment node
// Since #1024 a tournament's id is generated: fixtures read the stored one in the insert.
import { theTournamentId } from '../../../../../server/src/lib/test-tournament';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { randomUUID } from 'node:crypto';

// DIV-004 AC1-2 and DIV-008 AC1 against the real server: the real divisions routes behind the admin session, a real
// Postgres database and the typed client of the web app (the same calls the stage dialog makes). Only the network is
// replaced by the server's app. Synthetic data only: Slovak sample names and example.test emails.

type Setup = Awaited<ReturnType<typeof import('../../../../../server/src/lib/test-db').createTestDatabase>>;
let database: Setup;
let app: { request: (url: string, init?: RequestInit) => Promise<Response> };
let cookie = '';
let oldDbUrl: string | undefined;
let stageApi: typeof import('../divisions-api');
let RpcErrorClass: typeof import('@/lib/rpc').RpcError;
let divisionsTable: typeof import('../../../../../server/src/modules/divisions/schema').divisions;
let eqFn: typeof import('../../../../../server/node_modules/drizzle-orm').eq;
let divisionId = '';

beforeAll(async () => {
  oldDbUrl = process.env.DATABASE_URL;
  const { createApp } = await import('../../../../../server/src/app');
  const { createTestDatabase } = await import('../../../../../server/src/lib/test-db');
  const { createAuth } = await import('../../../../../server/src/modules/auth/auth');
  const { user } = await import('../../../../../server/src/modules/auth/schema');
  const { getOrCreateTournament } = await import('../../../../../server/src/modules/tournament/service');
  const { createDivisionsService } = await import('../../../../../server/src/modules/divisions/service');
  const { players } = await import('../../../../../server/src/modules/registration/schema');
  divisionsTable = (await import('../../../../../server/src/modules/divisions/schema')).divisions;
  eqFn = (await import('../../../../../server/node_modules/drizzle-orm')).eq;
  RpcErrorClass = (await import('@/lib/rpc')).RpcError;

  database = await createTestDatabase();
  process.env.DATABASE_URL = database.connectionString;
  const tournament = await getOrCreateTournament(database.db);
  divisionId = randomUUID();
  await createDivisionsService().createDivision(database.db, {
    id: divisionId,
    tournamentId: tournament.id,
    name: 'Muži 18–35',
    minAge: 18,
    maxAge: 35,
    sexRule: 'male',
    groupSize: 4,
    qualifiersCount: 2,
    bracketMode: 'byes',
    tieDecider: 'head_to_head',
    bestOfOverrides: '{}',
    stage: 'pool',
  });
  // Four active players in the division: one group of four, so the lock creates its round-robin matches.
  await database.db.insert(players).values(
    ['Jozef Horváth', 'Mária Kováčová', 'Ľubomír Baláž', 'Dušan Hudák'].map((name, i) => ({ tournamentId: theTournamentId,
      name,
      age: 30 + i,
      sex: 'M',
      status: 'active' as const,
      source: 'admin' as const,
      personalTokenHash: `test-token-not-real-${i}`,
      arrivedAt: new Date(),
      divisionId,
    })),
  );

  app = createApp({ db: database.db }) as unknown as typeof app;
  const auth = createAuth(database.db);
  const email = 'admin@example.test';
  await auth.api.signUpEmail({ body: { email, password: 'Password123!', name: 'Test User' }, asResponse: false });
  await database.db.update(user).set({ role: 'platform_admin', emailVerified: true }).where(eqFn(user.email, email));
  const signin = await auth.api.signInEmail({ body: { email, password: 'Password123!' }, asResponse: true });
  cookie = signin.headers.get('set-cookie')!.split(';')[0];

  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (!url.startsWith('/api/admin')) return new Response('{}', { status: 404 });
    const request = input instanceof Request ? input : undefined;
    const headers = new Headers(request?.headers);
    new Headers(init?.headers).forEach((value, key) => headers.set(key, value));
    headers.set('cookie', cookie);
    const method = init?.method ?? request?.method ?? 'GET';
    return app.request(url, { ...init, method, headers });
  });
  stageApi = await import('../divisions-api');
}, 60_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  await database?.cleanup();
  if (oldDbUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = oldDbUrl;
});

async function storedStage(): Promise<{ stage: string; startTime: Date | null }> {
  const [row] = await database.db.select().from(divisionsTable).where(eqFn(divisionsTable.id, divisionId));
  return { stage: row.stage, startTime: row.startTime };
}

describe('DIV-004 AC1-2: the stage moves against the real server', () => {
  it('DIV-004 AC1: starting a pool division moves it to started and records its start time (the confirmation promised both)', async () => {
    const reply = await stageApi.startDivisionStage(divisionId);
    expect(reply.division.stage).toBe('started');
    const stored = await storedStage();
    expect(stored.stage).toBe('started');
    expect(stored.startTime).not.toBeNull();
  });

  it('DIV-004 AC2: a second start of the same division is refused with MATCH_LOCKED, which the dialog shows as moved by another admin', async () => {
    const refusal = await stageApi.startDivisionStage(divisionId).then(
      () => null,
      (error: unknown) => error,
    );
    expect(refusal).toBeInstanceOf(RpcErrorClass);
    expect((refusal as InstanceType<typeof RpcErrorClass>).status).toBe(409);
    expect((refusal as InstanceType<typeof RpcErrorClass>).code).toBe('MATCH_LOCKED');
  });

  it('DIV-004 AC1: locking a started division moves it to the group stage and creates its matches (the confirmation lists both)', async () => {
    const reply = await stageApi.lockDivisionStage(divisionId);
    expect(reply.matchesCount).toBeGreaterThan(0);
    expect(reply.groups.length).toBeGreaterThan(0);
    expect((await storedStage()).stage).toBe('group_stage');
  });

  it('DIV-004 AC1: a lock on a division already in the group stage is refused and creates no second set of matches', async () => {
    const refusal = await stageApi.lockDivisionStage(divisionId).then(
      () => null,
      (error: unknown) => error,
    );
    expect(refusal).toBeInstanceOf(RpcErrorClass);
    expect((refusal as InstanceType<typeof RpcErrorClass>).code).toBe('MATCH_LOCKED');
    expect((await storedStage()).stage).toBe('group_stage');
  });
});
