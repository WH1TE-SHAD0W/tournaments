// @vitest-environment node
// Since #1024 a tournament's id is generated: fixtures read the stored one in the insert.
import { theTournamentId } from '../../../../../server/src/lib/test-tournament';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import type { createApp as CreateApp } from '../../../../../server/src/app';
import type { createTestDatabase as CreateTestDatabase } from '../../../../../server/src/lib/test-db';
import type { createTypedApiClient as CreateTypedApiClient, RpcError as RpcErrorClass } from '@/lib/rpc';

// The typed client the page uses, against the real server (createApp) and a real Postgres database: a working
// token, an unknown one and a deleted one (REG-003 AC3, AC4). Only the network hop is the server's own app.

type Server = Awaited<ReturnType<typeof CreateTestDatabase>>;
let database: Server;
let app: ReturnType<typeof CreateApp>;
let createTypedApiClient: typeof CreateTypedApiClient;
let RpcError: typeof RpcErrorClass;
let oldDbUrl: string | undefined;

const WORKING = 'test-token-not-real-real-0001';
const DELETED = 'test-token-not-real-real-0002';
const UNKNOWN = 'test-token-not-real-real-9999';

beforeAll(async () => {
  oldDbUrl = process.env.DATABASE_URL;
  const { createApp } = await import('../../../../../server/src/app');
  const { createTestDatabase } = await import('../../../../../server/src/lib/test-db');
  const { players } = await import('../../../../../server/src/modules/registration/schema');
  const { hashPersonalToken } = await import('../../../../../server/src/modules/registration/service');
  ({ createTypedApiClient } = await import('@/lib/rpc'));
  ({ RpcError } = await import('@/lib/rpc'));

  database = await createTestDatabase();
  process.env.DATABASE_URL = database.connectionString;
  app = createApp({ db: database.db });
  const { getOrCreateTournament } = await import('../../../../../server/src/modules/tournament/service');
  await getOrCreateTournament(database.db); // a player belongs to a tournament since #1024

  // Synthetic players (docs/05-slovak.md). The deleted one is a row that is removed again: this database
  // belongs to this file alone, so the table holds only that row when it is cleared.
  await database.db.insert(players).values({ tournamentId: theTournamentId,
    name: 'Mária Kováčová',
    age: 19,
    sex: 'F',
    personalTokenHash: hashPersonalToken(DELETED),
    divisionId: null,
  });
  await database.db.delete(players);
  await database.db.insert(players).values({ tournamentId: theTournamentId,
    name: 'Jakub Kováč',
    age: 24,
    sex: 'M',
    personalTokenHash: hashPersonalToken(WORKING),
    divisionId: null,
  });

  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    return app.request(url, init);
  });
}, 60_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  if (oldDbUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = oldDbUrl;
  await database.cleanup();
});

describe('REG-003 AC3, AC4: the player page asks the real server by the token', () => {
  it('REG-003 AC3: a working personal link answers 200 through the typed client', async () => {
    const client = createTypedApiClient().client;
    const res = await client.api.player.$get({ query: { token: WORKING } });
    expect(res.status).toBe(200);
  });

  it('REG-003 AC4: an unknown token rejects with 404 NOT_FOUND, the code the neutral page keys on', async () => {
    const client = createTypedApiClient().client;
    const error = await client.api.player.$get({ query: { token: UNKNOWN } }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RpcError);
    expect((error as InstanceType<typeof RpcError>).status).toBe(404);
    expect((error as InstanceType<typeof RpcError>).code).toBe('NOT_FOUND');
  });

  it('REG-003 AC4: a deleted token gets the same 404 as an unknown one', async () => {
    const client = createTypedApiClient().client;
    const unknown = await client.api.player.$get({ query: { token: UNKNOWN } }).catch((e: unknown) => e);
    const deleted = await client.api.player.$get({ query: { token: DELETED } }).catch((e: unknown) => e);
    expect((deleted as InstanceType<typeof RpcError>).status).toBe(404);
    expect((deleted as InstanceType<typeof RpcError>).code).toBe((unknown as InstanceType<typeof RpcError>).code);
  });
});
