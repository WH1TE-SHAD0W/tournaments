// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import type { createApp as CreateApp } from '../../../../../server/src/app';
import type { createTestDatabase as CreateTestDatabase } from '../../../../../server/src/lib/test-db';
import type { createTypedApiClient as CreateTypedApiClient } from '@/lib/rpc';
import type { PlayerPageData } from '../player-model';

// The typed client the page uses, against the real server (createApp) and a real Postgres database: the group
// position, a result, the call and its end (DSH-006 AC1, TAB-005 AC2). The view model reads the same answer the
// screen reads, so the banner state is checked the way the page shows it.

type Server = Awaited<ReturnType<typeof CreateTestDatabase>>;
let database: Server;
let app: ReturnType<typeof CreateApp>;
let createTypedApiClient: typeof CreateTypedApiClient;
let model: typeof import('../player-model');
let oldDbUrl: string | undefined;

const TOKEN = 'test-token-not-real-page-real-01';

beforeAll(async () => {
  oldDbUrl = process.env.DATABASE_URL;
  const { createApp } = await import('../../../../../server/src/app');
  const { createTestDatabase } = await import('../../../../../server/src/lib/test-db');
  const schemas = await import('../../../../../server/src/modules/tournament/schema');
  const divisionSchema = await import('../../../../../server/src/modules/divisions/schema');
  const groupSchema = await import('../../../../../server/src/modules/divisions/group-schema');
  const registration = await import('../../../../../server/src/modules/registration/schema');
  const registrationService = await import('../../../../../server/src/modules/registration/service');
  const tableSchema = await import('../../../../../server/src/modules/tables/schema');
  const scoring = await import('../../../../../server/src/modules/scoring/schema');
  ({ createTypedApiClient } = await import('@/lib/rpc'));
  model = await import('../player-model');

  database = await createTestDatabase();
  process.env.DATABASE_URL = database.connectionString;
  app = createApp({ db: database.db });
  const db = database.db;

  // Synthetic names from docs/05-slovak.md; the contact fields are fake and never leave the server.
  await db.insert(schemas.tournaments).values({ id: 'current',
    name: 'Rally', date: '2026-12-29', venue: 'Bratislava', status: 'Running', settings: '{}',
    registrationKeyHash: 'h', refereePinHash: 'h', pinVersion: 1,
  });
  await db.insert(divisionSchema.divisions).values({ id: 'd-m', tournamentId: 'current', name: 'Muži', stage: 'group_stage' });
  await db.insert(tableSchema.tables).values([
    { id: 't1', tournamentId: 'current', label: '1', status: 'free' },
    { id: 't2', tournamentId: 'current', label: '2', status: 'free' },
  ]);
  const add = async (name: string, token = `test-token-not-real-${name.length}-${name.charCodeAt(0)}`) => {
    const [row] = await db.insert(registration.players).values({ tournamentId: 'current',
      name, age: 31, sex: 'M', phone: '+421900111222', email: 'player@example.test',
      personalTokenHash: registrationService.hashPersonalToken(token),
      status: 'active', divisionId: 'd-m',
    }).returning();
    return row!.id;
  };
  const jan = await add('Ján Varga', TOKEN);
  const peter = await add('Peter Novák');
  const eva = await add('Eva Hudáková');
  await db.insert(groupSchema.groups).values({ id: 'g-a', divisionId: 'd-m', name: 'Skupina A', locked: true });
  await db.insert(groupSchema.groupMemberships).values(
    [jan, peter, eva].map((playerId, i) => ({ id: `g-a-m${i}`, groupId: 'g-a', playerId, position: i + 1 })),
  );
  // One result (Ján won 2:0 against Peter), one match to be called at table 2, one more scheduled.
  await db.insert(scoring.matches).values([
    { id: 'm1', divisionId: 'd-m', groupId: 'g-a', stage: 'group', round: 1, playerAId: jan, playerBId: peter, status: 'completed', winnerId: jan, tableId: null, bestOf: 3, queuePosition: null },
    { id: 'm2', divisionId: 'd-m', groupId: 'g-a', stage: 'group', round: 2, playerAId: eva, playerBId: jan, status: 'scheduled', winnerId: null, tableId: 't2', bestOf: 3, queuePosition: 1 },
  ]);
  await db.insert(scoring.games).values([
    { id: 'm1-g1', matchId: 'm1', index: 1, pointsA: 11, pointsB: 5, endedAt: new Date('2026-12-29T10:00:00Z') },
    { id: 'm1-g2', matchId: 'm1', index: 2, pointsA: 11, pointsB: 7, endedAt: new Date('2026-12-29T10:05:00Z') },
  ]);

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

/** The page's answer as the screen gets it, through the typed client. */
async function fetchPage(): Promise<PlayerPageData> {
  const res = await createTypedApiClient().client.api.player.$get({ query: { token: TOKEN } });
  return (await res.json()) as PlayerPageData;
}

describe('DSH-006 AC1, TAB-005 AC2: the player page against the real server', () => {
  it('DSH-006 AC1: the page shows the group position and the result from the player\'s side', async () => {
    const page = await fetchPage();
    expect(model.groupView(page)).toEqual({ kind: 'placed', position: 1 });
    const won = page.matches.find((m) => m.id === 'm1');
    expect(won && model.resultOf(won)).toEqual({ kind: 'won', setsWon: 2, setsLost: 0 });
    expect(model.setScores(won!)).toBe('11:5, 11:7');
    expect(page.called).toBeNull();
    expect(model.calledView(page)).toBeNull();
  });

  it('TAB-005 AC2: the banner appears when the match is called, with table and opponent, and goes when it starts', async () => {
    // The status is set the way the tables module sets it: one row, the id of m2 (a plain statement, no ORM import here).
    await database.pool.query('update matches set status = $1 where id = $2', ['called', 'm2']);
    const called = await fetchPage();
    expect(model.calledView(called)).toEqual({ matchId: 'm2', tableLabel: '2', opponent: 'Eva Hudáková' });

    await database.pool.query('update matches set status = $1 where id = $2', ['in_play', 'm2']);
    const started = await fetchPage();
    expect(model.calledView(started)).toBeNull();
    expect(model.orderMatches(started.matches)[0]?.id).toBe('m2');
  });
});
