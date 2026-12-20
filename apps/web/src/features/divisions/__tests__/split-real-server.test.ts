// @vitest-environment node
// Since #1024 a tournament's id is generated: fixtures read the stored one in the insert.
import { theTournamentId } from '../../../../../server/src/lib/test-tournament';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { randomUUID } from 'node:crypto';

// DIV-002 AC1-3 against the real server: the real divisions routes behind the admin session, a real Postgres database and
// the typed client functions of the review (the same calls the card makes). Only the network is replaced by the server's
// app. Synthetic data only: Slovak sample names and example.test emails.

type Setup = Awaited<ReturnType<typeof import('../../../../../server/src/lib/test-db').createTestDatabase>>;
let database: Setup;
let app: { request: (url: string, init?: RequestInit) => Promise<Response> };
let cookie = '';
let oldDbUrl: string | undefined;
let splitApi: typeof import('../split-api');
let splitModel: typeof import('../split-model');
let RpcErrorClass: typeof import('@/lib/rpc').RpcError;
let divisionsTable: typeof import('../../../../../server/src/modules/divisions/schema').divisions;
let playersTable: typeof import('../../../../../server/src/modules/registration/schema').players;
let eqFn: typeof import('../../../../../server/node_modules/drizzle-orm').eq;
let detiId = '';
let muziId = '';
let zenyId = '';
const ids: Record<string, string> = {};

beforeAll(async () => {
  oldDbUrl = process.env.DATABASE_URL;
  const { createApp } = await import('../../../../../server/src/app');
  const { createTestDatabase } = await import('../../../../../server/src/lib/test-db');
  const { createAuth } = await import('../../../../../server/src/modules/auth/auth');
  const { user } = await import('../../../../../server/src/modules/auth/schema');
  const { getOrCreateTournament } = await import('../../../../../server/src/modules/tournament/service');
  playersTable = (await import('../../../../../server/src/modules/registration/schema')).players;
  divisionsTable = (await import('../../../../../server/src/modules/divisions/schema')).divisions;
  eqFn = (await import('../../../../../server/node_modules/drizzle-orm')).eq;
  RpcErrorClass = (await import('@/lib/rpc')).RpcError;

  database = await createTestDatabase();
  process.env.DATABASE_URL = database.connectionString;
  const tournament = await getOrCreateTournament(database.db);
  // The five classic divisions (since #1317 a new tournament starts with one, DIV-001 item 1), found by name.
  const { addClassicDivisions } = await import('../../../../../server/src/lib/classic-divisions.test-util');
  await addClassicDivisions(database.db, tournament.id);
  const defaults = await database.db.select().from(divisionsTable).where(eqFn(divisionsTable.tournamentId, tournament.id));
  const byName = (name: string) => {
    const found = defaults.find((d) => d.name === name);
    if (!found) throw new Error("missing default division " + name);
    return found.id;
  };
  detiId = byName('Deti');
  muziId = byName('Muži 18–35');
  zenyId = byName('Ženy');

  const sample = [
    ['jozef', 'Jozef Horváth', 25, 'M'],
    ['dusan', 'Dušan Hudák', 30, 'M'],
    ['lubomir', 'Ľubomír Baláž', 22, 'M'],
    ['maria', 'Mária Kováčová', 40, 'F'],
    ['zuzana', 'Zuzana Lukáčová', null, 'F'],
    ['ivana', 'Ivana Mikulová', 15, 'F'],
  ] as const;
  for (const [key, name, age, sex] of sample) {
    const id = randomUUID();
    ids[key] = id;
    await database.db.insert(playersTable).values({ tournamentId: theTournamentId,
      id,
      name,
      age,
      sex,
      status: 'active',
      source: 'admin',
      personalTokenHash: `test-token-not-real-${key}`,
    });
  }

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
  splitApi = await import('../split-api');
  splitModel = await import('../split-model');
}, 60_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  await database?.cleanup();
  if (oldDbUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = oldDbUrl;
});

async function storedPlayer(key: string): Promise<{ divisionId: string | null; divisionManual: boolean; status: string }> {
  const [row] = await database.db.select().from(playersTable).where(eqFn(playersTable.id, ids[key]));
  return { divisionId: row.divisionId, divisionManual: row.divisionManual, status: row.status };
}

/** The divisions and players as the review reads them (the same two reads the card makes). */
async function readReview() {
  const suggestion = await splitApi.fetchSuggestion();
  const players = await splitApi.fetchSplitPlayers();
  const divisions = (await database.db.select().from(divisionsTable)).map((d) => ({
    id: d.id,
    name: d.name,
    minAge: d.minAge,
    maxAge: d.maxAge,
    sexRule: d.sexRule as 'any' | 'male' | 'female',
    stage: d.stage as 'pool' | 'started' | 'group_stage' | 'playoffs' | 'completed',
  }));
  return { review: splitModel.buildReview(suggestion, players, divisions), suggestion, players, divisions };
}

describe('DIV-002 AC1-3: the suggestion and the accept against the real server', () => {
  it('DIV-002 AC1: the suggestion gives each player with age and sex the rule division, and leaves the player without age unplaced', async () => {
    const suggestion = await splitApi.fetchSuggestion();
    const byPlayer = new Map(suggestion.assignments.map((a) => [a.playerId, a.divisionId]));
    expect(byPlayer.get(ids.jozef)).toBe(muziId);
    expect(byPlayer.get(ids.maria)).toBe(zenyId);
    expect(byPlayer.get(ids.ivana)).toBe(detiId);
    expect(suggestion.unplaced).toContain(ids.zuzana);
  });

  it('DIV-002 AC1: reading the suggestion stores nothing: no player has a division after it', async () => {
    await readReview();
    expect((await storedPlayer('jozef')).divisionId).toBeNull();
    expect((await storedPlayer('maria')).divisionId).toBeNull();
  });

  it('DIV-002 AC2: the accept stores exactly the rows the admin chose, with the manual flag where the choice differs from the suggestion', async () => {
    const { review } = await readReview();
    const rows = review.rows.map((row) => {
      if (row.playerId === ids.dusan) return { ...row, chosen: detiId };
      if (row.playerId === ids.lubomir) return { ...row, chosen: null };
      return row;
    });
    const reply = await splitApi.acceptSuggestion(splitModel.acceptAssignments(rows));
    expect(reply.assignedCount).toBe(4);
    expect(reply.skippedManual).toEqual([]);
    expect(await storedPlayer('dusan')).toEqual({ divisionId: detiId, divisionManual: true, status: 'active' });
    expect(await storedPlayer('jozef')).toEqual({ divisionId: muziId, divisionManual: false, status: 'active' });
    expect((await storedPlayer('lubomir')).divisionId).toBeNull();
  });

  it('DIV-002 AC3: a player moved by hand after the review is skipped and named in the reply; the manual move stays', async () => {
    const { review } = await readReview();
    await database.db.update(playersTable).set({ divisionId: zenyId, divisionManual: true }).where(eqFn(playersTable.id, ids.lubomir));
    const reply = await splitApi.acceptSuggestion(
      splitModel.acceptAssignments(review.rows.map((row) => (row.playerId === ids.lubomir ? { ...row, chosen: muziId } : { ...row, chosen: null }))),
    );
    expect(reply.skippedManual).toEqual([ids.lubomir]);
    expect(reply.assignedCount).toBe(0);
    expect(await storedPlayer('lubomir')).toEqual({ divisionId: zenyId, divisionManual: true, status: 'active' });
  });

  it('DIV-002 AC2: a withdrawn player in the review is refused with 400 on assignments, and nothing is stored', async () => {
    // Zuzana is the one player still in the pool (the earlier tests placed the others). She is given a division by hand
    // in the review, then withdrawn before the accept: the server refuses the whole accept.
    const { review } = await readReview();
    await database.db.update(playersTable).set({ status: 'withdrawn' }).where(eqFn(playersTable.id, ids.zuzana));
    const rows = review.rows.map((row) => (row.playerId === ids.zuzana ? { ...row, chosen: detiId } : { ...row, chosen: null }));
    const refusal = await splitApi.acceptSuggestion(splitModel.acceptAssignments(rows)).then(
      () => null,
      (error: unknown) => error,
    );
    expect(refusal).toBeInstanceOf(RpcErrorClass);
    expect((refusal as InstanceType<typeof RpcErrorClass>).status).toBe(400);
    expect((refusal as InstanceType<typeof RpcErrorClass>).field).toBe('assignments');
    expect((await storedPlayer('zuzana')).divisionId).toBeNull();
  });

  it('DIV-002 AC2: a division that is gone is refused with 404 NOT_FOUND', async () => {
    const refusal = await splitApi.acceptSuggestion([{ playerId: ids.jozef, divisionId: randomUUID(), manual: true }]).then(
      () => null,
      (error: unknown) => error,
    );
    expect(refusal).toBeInstanceOf(RpcErrorClass);
    expect((refusal as InstanceType<typeof RpcErrorClass>).status).toBe(404);
    expect((refusal as InstanceType<typeof RpcErrorClass>).code).toBe('NOT_FOUND');
  });
});
