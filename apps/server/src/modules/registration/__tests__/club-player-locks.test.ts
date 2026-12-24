import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import pkg from 'pg';
import { eq, sql } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import type { Db } from '../../../lib/db.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { players } from '../schema.js';
import { setClubPlayer } from '../service.js';

// ADM-018: the club-player mark takes the division locks in the one order of the server. Real Postgres; synthetic names.

const T = 'club-locks-t';
const LOCK = 'SELECT pg_advisory_xact_lock(hashtext($1))';

async function connect(connectionString: string) {
  const client = new pkg.Client({ connectionString });
  await client.connect();
  return client;
}

/** Waits until `n` connections of this test database wait for an advisory lock. */
async function untilWaiting(db: Db, n: number) {
  for (let i = 0; i < 200; i++) {
    const res = await db.execute(sql`select count(*)::int as n from pg_locks l join pg_stat_activity a on a.pid = l.pid where l.locktype = 'advisory' and not l.granted and a.datname = current_database()`);
    if (Number((res.rows[0] as { n: number }).n) >= n) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`never saw ${n} waiting lock(s)`);
}

describe('ADM-018 AC1: marking a club player while the player is moved', () => {
  it('ADM-018 AC1: a mark asked for during a move does not deadlock with a writer that locks the divisions in order', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    const move = await connect(connectionString);
    const writer = await connect(connectionString);
    try {
      await db.insert(tournaments).values({ id: T, name: 'Vianočný turnaj', date: '2026-12-29', venue: 'Trnava', status: 'Running', refereePinHash: 'dummyhash' });
      await db.insert(divisions).values(['div-a', 'div-b'].map((id) => ({ id, tournamentId: T, name: id, stage: 'started' as const })));
      const id = randomUUID();
      await db.insert(players).values({ id, tournamentId: T, name: 'Ján Vlček', age: 30, sex: 'M', status: 'active', source: 'admin', divisionId: 'div-b', personalTokenHash: `h-${id}`, arrivedAt: new Date() });

      // The player is being moved from B to A when the mark is asked for.
      await move.query('BEGIN');
      await move.query(LOCK, ['division-groups:div-b']);
      await move.query("UPDATE players SET division_id = 'div-a' WHERE id = $1", [id]);
      // Another writer (a start, a move) takes A first and then B: the sorted order.
      await writer.query('BEGIN');
      await writer.query(LOCK, ['division-groups:div-a']);
      const mark = setClubPlayer(db, id, true, 'admin@example.test', T).then((r) => r, (e: unknown) => e);
      await untilWaiting(db, 1);
      await move.query('COMMIT');
      await new Promise((r) => setTimeout(r, 300));
      const both = writer.query(LOCK, ['division-groups:div-b']).then(() => 'locked', (e: unknown) => e);
      expect(await both).toBe('locked');
      await writer.query('COMMIT');

      expect(await mark).toMatchObject({ id, clubPlayer: true, divisionId: 'div-a' });
      const [row] = await db.select().from(players).where(eq(players.id, id));
      expect(row).toMatchObject({ clubPlayer: true, divisionId: 'div-a' });
    } finally {
      await move.end().catch(() => undefined);
      await writer.end().catch(() => undefined);
      await cleanup();
    }
  });
});
