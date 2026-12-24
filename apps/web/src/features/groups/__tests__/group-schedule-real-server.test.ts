// @vitest-environment node
// Since #1024 a tournament's id is generated: fixtures read the stored one in the insert.
import { theTournamentId } from '../../../../../server/src/lib/test-tournament';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { QueryClient } from '@tanstack/react-query';
import { bergerRounds } from '@tournaments/rules';

// DIV-008 AC1 against the real server: start, lock, then the schedule the groups screen reads (the public standings read,
// `fetchSchedule`) and the members of the group (`fetchGroups`). The schedule must hold the Berger pairs of packages/rules
// for 3, 4 and 5 players, round by round. Synthetic data only: Slovak sample names and example.test emails.

type Setup = Awaited<ReturnType<typeof import('../../../../../server/src/lib/test-db').createTestDatabase>>;
let database: Setup;
let cookie = '';
let oldDbUrl: string | undefined;
let stageApi: typeof import('../../divisions/divisions-api');
let groupsApi: typeof import('../api');
let scheduleModel: typeof import('../schedule-model');
let eqFn: typeof import('../../../../../server/node_modules/drizzle-orm').eq;
let divisionsTable: typeof import('../../../../../server/src/modules/divisions/schema').divisions;
const divisionIds: Record<number, string> = {};
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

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

  database = await createTestDatabase();
  process.env.DATABASE_URL = database.connectionString;
  const tournament = await getOrCreateTournament(database.db);
  const divisions = createDivisionsService();
  const names = ['Jozef Horváth', 'Mária Kováčová', 'Ľubomír Baláž', 'Dušan Hudák', 'Peter Novák'];
  // One division per size. A group size of 5 keeps every division in one group.
  for (const count of [3, 4, 5]) {
    const id = randomUUID();
    divisionIds[count] = id;
    await divisions.createDivision(database.db, {
      id,
      tournamentId: tournament.id,
      name: `Skupina ${count} hráčov`,
      minAge: 18,
      maxAge: 35,
      sexRule: 'any',
      groupSize: 5,
      qualifiersCount: 2,
      bracketMode: 'byes',
      tieDecider: 'head_to_head',
      bestOfOverrides: '{}',
      stage: 'pool',
    });
  }
  // The players come after every division: a new division reassigns players by age (DIV-001 item 6), and these
  // divisions share one range on purpose.
  for (const count of [3, 4, 5]) {
    const id = divisionIds[count]!;
    await database.db.insert(players).values(
      names.slice(0, count).map((name, i) => ({ tournamentId: theTournamentId,
        name,
        age: 30 + i,
        sex: 'M',
        status: 'active' as const,
        source: 'admin' as const,
        personalTokenHash: `test-token-not-real-${count}-${i}`,
        arrivedAt: new Date(),
        divisionId: id,
        // Placed by hand: since #1317 a start takes the fitting players of other pool divisions (DIV-004 item 3), and
        // these divisions share one range on purpose, so each keeps its own players only as a manual placement.
        divisionManual: true,
      })),
    );
  }

  const app = createApp({ db: database.db }) as unknown as { request: (url: string, init?: RequestInit) => Promise<Response> };
  const auth = createAuth(database.db);
  const email = 'admin@example.test';
  await auth.api.signUpEmail({ body: { email, password: 'Password123!', name: 'Test User' }, asResponse: false });
  await database.db.update(user).set({ role: 'platform_admin', emailVerified: true }).where(eqFn(user.email, email));
  const signin = await auth.api.signInEmail({ body: { email, password: 'Password123!' }, asResponse: true });
  cookie = signin.headers.get('set-cookie')!.split(';')[0];

  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (!url.startsWith('/api/admin') && !url.startsWith('/api/public')) return new Response('{}', { status: 404 });
    const request = input instanceof Request ? input : undefined;
    const headers = new Headers(request?.headers);
    new Headers(init?.headers).forEach((value, key) => headers.set(key, value));
    headers.set('cookie', cookie);
    const method = init?.method ?? request?.method ?? 'GET';
    return app.request(url, { ...init, method, headers });
  });
  stageApi = await import('../../divisions/divisions-api');
  groupsApi = await import('../api');
  scheduleModel = await import('../schedule-model');
}, 60_000);

afterAll(async () => {
  vi.unstubAllGlobals();
  await database?.cleanup();
  if (oldDbUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = oldDbUrl;
});

describe('DIV-008 AC1: the schedule of a locked group against the real server', () => {
  it('DIV-008 AC1: before the lock the schedule read has no group for the division, so the screen shows no invented fixture', async () => {
    await stageApi.startDivisionStage(divisionIds[5]!);
    const reply = await groupsApi.fetchSchedule(queryClient, divisionIds[5]!);
    expect(scheduleModel.scheduleOf(reply, divisionIds[5]!)).toEqual([]);
  });

  for (const count of [3, 4, 5]) {
    it(`DIV-008 AC1: locking ${count} players gives the schedule the Berger pairs of packages/rules, round by round`, async () => {
      const id = divisionIds[count]!;
      if (count !== 5) await stageApi.startDivisionStage(id);
      await stageApi.lockDivisionStage(id);

      const reply = await groupsApi.fetchSchedule(queryClient, id);
      const groups = scheduleModel.scheduleOf(reply, id);
      expect(groups).toHaveLength(1);
      const fixtures = groups[0]!.fixtures;

      // The members in draw position order: the index Berger uses (1-based) is the position.
      const board = await groupsApi.fetchGroups(queryClient, id);
      const members = [...board[0]!.members].sort((a, b) => a.position - b.position);
      expect(members).toHaveLength(count);

      // Each pair keeps the side A and side B that bergerRounds gives it (the pair is not sorted).
      const expected = bergerRounds(count).flatMap((round, index) =>
        round
          .filter(([a, b]) => a <= count && b <= count)
          .map(([a, b]) => `${index + 1}|${members[a - 1]!.playerId}|${members[b - 1]!.playerId}`),
      );
      const actual = fixtures.map((f) => `${f.round}|${f.playerA!.id}|${f.playerB!.id}`);
      expect([...actual].sort()).toEqual([...expected].sort());
      expect(fixtures.every((f) => f.stage === 'group')).toBe(true);
      expect(fixtures).toHaveLength((count * (count - 1)) / 2);
      expect(fixtures.every((f) => f.status === 'scheduled')).toBe(true);
      expect(scheduleModel.roundsOf(fixtures)).toEqual(bergerRounds(count).map((_, i) => i + 1));
      if (count % 2 === 1) {
        // An odd group: exactly one player rests in each round, and no fixture names them.
        for (const round of scheduleModel.roundsOf(fixtures)) {
          expect(scheduleModel.restingNames(members.map((m) => ({ playerId: m.playerId, name: m.name })), fixtures, round)).toHaveLength(1);
        }
      }
      const [row] = await database.db.select().from(divisionsTable).where(eqFn(divisionsTable.id, id));
      expect(row!.stage).toBe('group_stage');
    });
  }
});
