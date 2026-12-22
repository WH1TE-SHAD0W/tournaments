import { theTournamentId } from '../../../lib/test-tournament.js';
import { describe, it, expect } from 'vitest';
import { execFile } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { promisify } from 'node:util';
import { eq, sql } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { divisions } from '../../divisions/schema.js';
import { groups, groupMemberships } from '../../divisions/group-schema.js';
import { matches, games, issueFlags } from '../../scoring/schema.js';
import { liveMatchStates } from '../../scoring/live-schema.js';
import { tables } from '../../tables/schema.js';
import { auditService } from '../../audit/service.js';
import { createIdempotencyService } from '../../idempotency/service.js';
import { players } from '../schema.js';
import { addPlayerByHand, editPlayer, hashPersonalToken } from '../service.js';
import { ANONYMISED_PLAYER_NAME, deletePlayerData, playerVersion } from '../delete.js';

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>['db'];

const run = promisify(execFile);

/**
 * PRV-004 item 2: a backup is a `pg_dump` of the database. This takes one the same way (plain SQL, every
 * table, schema and data) of the test database, so what a backup taken after the deletion holds is exactly
 * what this returns. `pg_dump` comes from the machine running the tests (in CI, the runner image's
 * PostgreSQL 16 client, matching the `postgres:16-alpine` service).
 */
async function dump(connectionString: string): Promise<string> {
  const { stdout } = await run('pg_dump', ['--format=plain', '--no-owner', '--no-privileges', `--dbname=${connectionString}`], {
    maxBuffer: 256 * 1024 * 1024,
    encoding: 'utf8',
  });
  return stdout;
}

/** A unique marker of letters only (no digits, so it fits a name and survives any JSON escaping as is). */
function marker(): string {
  const letters = 'BCDFGHJKLMNPQRSTVWXZ';
  return Array.from({ length: 12 }, (_, i) => (i === 0 ? letters[randomInt(letters.length)] : letters[randomInt(letters.length)].toLowerCase())).join('');
}

const REFEREE = 'Ján Varga';

/**
 * One division with a locked group of four, finished and queued group matches, a playoff semi-final she won
 * and a final in play (live state row, an issue flag), each with a referee's typed name, audit entries that
 * hold her data, and stored request replies that carry it.
 */
async function seed(db: TestDb, who: { name: string; nickname: string; phone: string; email: string }) {
  await getOrCreateTournament(db);
  const [division] = await db.select().from(divisions).limit(1);
  await db.insert(tables).values([
    { id: 't1', tournamentId: theTournamentId, label: '1' },
    { id: 't2', tournamentId: theTournamentId, label: '2' },
  ]);
  const her = await addPlayerByHand(db, { name: who.name, age: 15, sex: 'F', phone: who.phone, email: who.email, parentConsent: true, showName: false, nickname: who.nickname });
  const maria = await addPlayerByHand(db, { name: 'Mária Kováčová', age: 16, sex: 'F', email: 'maria.kovacova@example.test' });
  const lucia = await addPlayerByHand(db, { name: 'Lucia Szabová', age: 17, sex: 'F' });
  const katarina = await addPlayerByHand(db, { name: 'Katarína Molnárová', age: 15, sex: 'F', parentConsent: true });
  // An edit writes an audit entry with her contact details before and after.
  await editPlayer(db, her.player.id, { phone: '+421 900 000 001' });
  await editPlayer(db, her.player.id, { phone: who.phone });
  const ids = [her, maria, lucia, katarina].map((p) => p.player.id);
  const [z, m, l, k] = ids;
  await db.update(players).set({ divisionId: division.id }).where(sql`${players.id} in ${ids}`);
  await db.insert(groups).values({ id: 'g1', divisionId: division.id, name: 'A', locked: true });
  for (const [i, playerId] of ids.entries()) {
    await db.insert(groupMemberships).values({ id: `g1-m${i}`, groupId: 'g1', playerId, position: i + 1 });
  }
  await db.insert(matches).values([
    { id: 'm1', divisionId: division.id, groupId: 'g1', round: 1, playerAId: z, playerBId: m, status: 'completed', winnerId: z, tableId: 't1', refereeName: REFEREE },
    { id: 'm2', divisionId: division.id, groupId: 'g1', round: 1, playerAId: l, playerBId: k, status: 'completed', winnerId: k, tableId: 't2', refereeName: REFEREE },
    { id: 'm3', divisionId: division.id, groupId: 'g1', round: 2, playerAId: z, playerBId: l, status: 'scheduled', tableId: 't1', queuePosition: 1 },
    { id: 'p1', divisionId: division.id, stage: 'playoff', round: 1, playerAId: z, playerBId: k, status: 'completed', winnerId: z, tableId: 't1', refereeName: REFEREE, nextMatchId: 'p2', nextMatchSlot: 'A' },
    { id: 'p2', divisionId: division.id, stage: 'playoff', round: 2, playerAId: z, playerBId: m, status: 'in_play', tableId: 't2', refereeName: REFEREE, version: 4 },
  ]);
  await db.insert(games).values([
    { id: 'm1-1', matchId: 'm1', index: 1, pointsA: 11, pointsB: 7 },
    { id: 'm1-2', matchId: 'm1', index: 2, pointsA: 11, pointsB: 9 },
    { id: 'p1-1', matchId: 'p1', index: 1, pointsA: 11, pointsB: 8 },
    { id: 'p1-2', matchId: 'p1', index: 2, pointsA: 12, pointsB: 10 },
  ]);
  await db.insert(liveMatchStates).values({ matchId: 'p2', currentSet: 1, pointsA: 4, pointsB: 3, lastTapSeq: 7, undoHistory: [{ pointsA: 3, pointsB: 3 }] });
  await db.insert(issueFlags).values({ kind: 'injury', refereeName: REFEREE, tableId: 't2', matchId: 'p2' });
  // Admin actions about several players, and a score change on her match, both holding her name.
  await auditService.record(db, {
    who: 'admin@example.test',
    what: 'division.move_players',
    after: { moved: [{ id: z, name: who.name, age: 15 }, { id: m, name: 'Mária Kováčová', age: 16 }] },
  });
  await auditService.record(db, {
    who: 'admin@example.test',
    what: 'match.score_change',
    playerId: z,
    before: { match: 'p1', playerA: who.name, games: [[11, 8], [11, 10]] },
    after: { match: 'p1', playerA: who.name, games: [[11, 8], [12, 10]] },
  });
  // Stored replies (idempotency): one that carries her data, one that does not.
  const service = createIdempotencyService(db);
  await service.checkAndStore('req-hers', 'POST /api/admin/players', async () => ({ status: 201, body: { player: { id: z, name: who.name, phone: who.phone, email: who.email } } }));
  await service.checkAndStore('req-other', 'POST /api/admin/players', async () => ({ status: 201, body: { player: { id: m, name: 'Mária Kováčová' } } }));
  return { her };
}

describe('PRV-004: a backup taken after a deletion', () => {
  it('PRV-004 AC2: a pg_dump taken after "delete this player" holds no trace of her name, marker, phone, email or personal link', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    try {
      const mark = marker();
      const surname = 'Balážová';
      const who = {
        name: `Zuzana ${surname} ${mark}`,
        nickname: `Zuzka ${marker()}`, // its own marker, so finding it proves the nickname itself was stored
        phone: `+421 9${randomInt(10)}${randomInt(10)} ${randomInt(100, 1000)} ${randomInt(100, 1000)}`,
        email: `zuzana.${mark.toLowerCase()}@example.test`,
      };
      const { her } = await seed(db, who);
      const tokenHash = hashPersonalToken(her.personalToken);
      const needles: Record<string, string> = {
        name: who.name,
        nickname: who.nickname,
        surname: `${surname} ${mark}`,
        marker: mark,
        markerLowerCase: mark.toLowerCase(),
        phone: who.phone,
        phoneDigits: who.phone.replace(/\D/g, ''),
        email: who.email,
        personalToken: her.personalToken,
        personalTokenHash: tokenHash,
      };

      // The search works: a dump taken before the deletion holds every one of them (the phone's digits only
      // where it is stored as typed, so that one is checked after the deletion alone).
      const before = await dump(connectionString);
      for (const [label, needle] of Object.entries(needles)) {
        if (label === 'phoneDigits' || label === 'personalToken') continue;
        expect(before.includes(needle), `before: ${label}`).toBe(true);
      }

      const [record] = await db.select().from(players).where(eq(players.id, her.player.id));
      const result = await deletePlayerData(db, her.player.id, playerVersion(record.updatedAt), 'admin@example.test', { requestId: 'req-delete' });
      expect(result.mode).toBe('anonymised');

      const after = await dump(connectionString);
      // Labels only in the failure message: no personal data in test output.
      const found = Object.entries(needles)
        .filter(([, needle]) => after.includes(needle))
        .map(([label]) => label);
      expect(found).toEqual([]);

      // The dump is a real backup of the rest: her results under the placeholder, the other players, the
      // referee's typed name and every match are still in it.
      expect(after).toContain(ANONYMISED_PLAYER_NAME);
      expect(after).toContain('Mária Kováčová');
      expect(after).toContain('Katarína Molnárová');
      expect(after).toContain(REFEREE);
      for (const id of ['m1', 'm2', 'm3', 'p1', 'p2']) expect(after).toMatch(new RegExp(`^${id}\\t`, 'm'));
    } finally {
      await cleanup();
    }
  });
});
