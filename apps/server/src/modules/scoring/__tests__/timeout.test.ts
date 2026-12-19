import { theTournamentId } from '../../../lib/test-tournament.js';
import { describe, it, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { updateTournamentDetails, hashPin } from '../../tournament/service.js';
import { divisions } from '../../divisions/schema.js';
import { players } from '../../registration/schema.js';
import { tables } from '../../tables/schema.js';
import { tournaments } from '../../tournament/schema.js';
import { auditEntries } from '../../audit/schema.js';
import { games, matches } from '../schema.js';
import { liveMatchStates } from '../live-schema.js';
import { applyTimeout, type TimeoutInput } from '../timeout.js';

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>['db'];

interface Fx {
  app: ReturnType<typeof createApp>;
  cookie: string;
  id: string;
  db: TestDb;
}

/** A match in play at 0:0 with the referee's device holding the lock, reached through createApp only. */
async function setup(db: TestDb): Promise<Fx> {
  await updateTournamentDetails(db, { refereePinHash: await hashPin('1234'), pinVersion: 1 }, 'admin@tournaments.sk');
  const app = createApp({ db });
  const signin = await app.request('/api/referee/signin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin: '1234' }),
  });
  const cookie = signin.headers.get('set-cookie')!.split(';')[0];
  const [t] = await db.select().from(tournaments).limit(1);
  await db.insert(divisions).values({ id: 'div-a', tournamentId: t.id, name: 'Muži', stage: 'group_stage' });
  await db.insert(tables).values({ id: 't1', tournamentId: t.id, label: '1', status: 'in_play' });
  const ps = await db.insert(players).values(
    ['Jozef Horváth', 'Mária Kováčová'].map((name, i) => ({ tournamentId: theTournamentId, name, age: 20, sex: 'M', email: `p${i}@example.test`, personalTokenHash: `test-hash-not-real-${i}` })),
  ).returning();
  const id = randomUUID();
  await db.insert(matches).values({
    id, divisionId: 'div-a', round: 1, playerAId: ps[0].id, playerBId: ps[1].id, tableId: 't1', status: 'in_play',
    bestOf: 3, refereeName: 'Dušan', lockDeviceId: 'device-1', lockExpiry: new Date(Date.now() + 60_000),
  });
  await db.insert(liveMatchStates).values({ matchId: id, currentSet: 1, firstServer: 'A' });
  await db.insert(games).values({ id: randomUUID(), matchId: id, index: 1, startedAt: new Date() });
  return { app, cookie, id, db };
}

const body = (over: Partial<TimeoutInput> = {}): TimeoutInput => ({ version: 1, seq: 1, deviceId: 'device-1', player: 'A', ...over });

function send(f: Fx, action: 'start' | 'cancel' | 'remove', payload: unknown, requestId: string): Promise<Response> {
  return Promise.resolve(
    f.app.request(`/api/referee/matches/${f.id}/timeout/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: f.cookie, 'x-request-id': requestId },
      body: JSON.stringify(payload),
    }),
  );
}

async function live(f: Fx) {
  return (await f.db.select().from(liveMatchStates).where(eq(liveMatchStates.matchId, f.id)))[0];
}

async function tableSeq(f: Fx): Promise<number> {
  return (await f.db.select().from(tables).where(eq(tables.id, 't1')))[0].eventSeq;
}

describe('SCO-009 AC2 & AC3 & PLT-001: a one-minute timeout is started and cancelled on the live row', () => {
  it('SCO-009 AC3: start sets the end to the server clock plus 60 seconds, and only the live row holds it', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      // The server's clock is 26 years off: the end must follow the server clock, not the stored lock.
      const serverNow = new Date('2000-01-01T00:00:00Z');
      const before = await db.select().from(matches).where(eq(matches.id, f.id));
      const res = await applyTimeout(db, f.id, 'start', body(), { now: serverNow });
      expect(res.ok).toBe(true);
      const row = await live(f);
      expect(row.timeoutEnd?.toISOString()).toBe('2000-01-01T00:01:00.000Z');
      // The match row carries no timeout column: only the live row holds the end time (SCO-009 AC3).
      const after = await db.select().from(matches).where(eq(matches.id, f.id));
      expect(Object.keys(after[0])).not.toContain('timeoutEnd');
      expect(before[0].version).toBe(after[0].version);
    } finally {
      await cleanup();
    }
  });

  it('SCO-009 AC3: a start through the route ends about one minute after the database now', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const res = await send(f, 'start', body(), 'req-365-clock');
      expect(res.status).toBe(200);
      const [{ now }] = (await db.execute(sql`select clock_timestamp() as now`)).rows as { now: Date }[];
      const end = (await live(f)).timeoutEnd!.getTime();
      const ms = end - new Date(now).getTime();
      expect(ms).toBeGreaterThan(55_000);
      expect(ms).toBeLessThanOrEqual(60_000);
    } finally {
      await cleanup();
    }
  });

  it('SCO-009 AC2: a running countdown is cancelled early: the end is cleared and the reply says null', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      expect((await send(f, 'start', body(), 'req-365-start')).status).toBe(200);
      const res = await send(f, 'cancel', body({ seq: 2 }), 'req-365-cancel');
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ timeout: { seq: 2, timeoutEndsAt: null, timeoutUsed: { A: true, B: false } } });
      expect(await live(f)).toMatchObject({ timeoutEnd: null, lastTapSeq: 2 });
    } finally {
      await cleanup();
    }
  });

  it('SCO-009 AC2: a cancel when no countdown is set is refused with INVALID_STATE and changes nothing', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const res = await send(f, 'cancel', body(), 'req-365-nothing');
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'INVALID_STATE' });
      expect(await live(f)).toMatchObject({ timeoutEnd: null, lastTapSeq: 0 });
    } finally {
      await cleanup();
    }
  });

  it('SCO-009 AC3 & PLT-001 AC1: the other player\'s start while the countdown runs is refused with INVALID_STATE; once it has expired, it is allowed', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      expect((await send(f, 'start', body(), 'req-365-a')).status).toBe(200);
      const again = await send(f, 'start', body({ seq: 2, player: 'B' }), 'req-365-b');
      expect(again.status).toBe(409);
      expect(await again.json()).toMatchObject({ code: 'INVALID_STATE' });
      // The countdown ended long ago (its end is in the past): it is no longer running, so a start is allowed.
      await db.update(liveMatchStates).set({ timeoutEnd: new Date('1999-01-01T00:01:00Z') }).where(eq(liveMatchStates.matchId, f.id));
      const expired = await applyTimeout(db, f.id, 'start', body({ seq: 2, player: 'B' }), { now: new Date('2000-01-01T00:00:00Z') });
      expect(expired.ok).toBe(true);
    } finally {
      await cleanup();
    }
  });

  it('SCO-009 AC2 & LIV-001: start and cancel each send a score event with the end time (null once cancelled) and the next table seq', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const listener = await db.$client.connect();
      await listener.query('LISTEN table_t1');
      const notes: Record<string, unknown>[] = [];
      listener.on('notification', (n) => notes.push(JSON.parse(n.payload ?? '{}')));
      try {
        await send(f, 'start', body(), 'req-365-ev-1');
        await send(f, 'cancel', body({ seq: 2 }), 'req-365-ev-2');
        await new Promise((r) => setTimeout(r, 200));
        // Each also sends the table's `match` refresh, so public screens reload the used timeouts (SCO-009 Default).
        expect(notes.map((n) => n.kind)).toEqual(['score', 'refresh', 'score', 'refresh']);
        expect(notes[0]).toMatchObject({ kind: 'score', match: f.id, seq: 1 });
        expect(typeof notes[0].timeoutEndsAt).toBe('string');
        expect(notes[1]).toMatchObject({ kind: 'refresh', what: 'match', seq: 2 });
        expect(notes[2]).toMatchObject({ kind: 'score', match: f.id, seq: 3, timeoutEndsAt: null });
      } finally {
        listener.release();
      }
      expect(await tableSeq(f)).toBe(4);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC3: a stale version is 409 STALE_VERSION with the current state, and nothing changes', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const res = await send(f, 'start', body({ version: 2 }), 'req-365-stale');
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'STALE_VERSION', match: { id: f.id, version: 1 } });
      expect(await live(f)).toMatchObject({ timeoutEnd: null, lastTapSeq: 0 });
    } finally {
      await cleanup();
    }
  });

  it('SCO-004 AC2 & LIV-003 AC4: a device that does not hold the lock is refused with MATCH_LOCKED and no holder id', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const res = await send(f, 'start', body({ deviceId: 'device-2' }), 'req-365-other');
      expect(res.status).toBe(409);
      const text = await res.text();
      expect(text).toContain('MATCH_LOCKED');
      expect(text).not.toContain('device-1');
      expect(await live(f)).toMatchObject({ timeoutEnd: null });
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2: a repeated request id returns the first result, the countdown is not restarted and the score is sent once', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const first = await send(f, 'start', body(), 'req-365-rep');
      const firstText = await first.text();
      const endFirst = (await live(f)).timeoutEnd!.getTime();
      await new Promise((r) => setTimeout(r, 30));
      const again = await send(f, 'start', body(), 'req-365-rep');
      expect(again.headers.get('X-Idempotent-Replay')).toBe('true');
      expect(await again.text()).toBe(firstText);
      expect((await live(f)).timeoutEnd!.getTime()).toBe(endFirst);
      expect(await tableSeq(f)).toBe(2);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC4: start and cancel each write one audit entry with the match id, and no referee name is stored in the reply', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const started = await send(f, 'start', body(), 'req-365-audit-1');
      expect(await started.text()).not.toContain('Dušan');
      await send(f, 'cancel', body({ seq: 2 }), 'req-365-audit-2');
      const entries = await db.select().from(auditEntries).where(eq(auditEntries.matchId, f.id));
      expect(entries.map((e) => e.what).sort()).toEqual(['timeout.cancel', 'timeout.start']);
    } finally {
      await cleanup();
    }
  });
});

describe('SCO-009 items 4 to 7: one timeout per player, taken back on a mis-tap, never by Undo', () => {
  async function used(f: Fx) {
    const [m] = await f.db.select({ a: matches.timeoutUsedA, b: matches.timeoutUsedB, version: matches.version }).from(matches).where(eq(matches.id, f.id));
    return m;
  }

  it('SCO-009 AC4: a start without the player is refused with 400 VALIDATION_ERROR and changes nothing', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const res = await send(f, 'start', { version: 1, seq: 1, deviceId: 'device-1' }, 'req-1076-noplayer');
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: 'VALIDATION_ERROR' });
      expect(await used(f)).toMatchObject({ a: false, b: false });
    } finally {
      await cleanup();
    }
  });

  it('SCO-009 AC4: a start marks that player\'s timeout used without raising the version; a second one for the same player is 409 INVALID_STATE, even after a cancel', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const res = await send(f, 'start', body(), 'req-1076-a1');
      expect(await res.json()).toMatchObject({ timeout: { seq: 1, timeoutUsed: { A: true, B: false } } });
      expect(await used(f)).toEqual({ a: true, b: false, version: 1 });
      expect((await send(f, 'cancel', body({ seq: 2 }), 'req-1076-a2')).status).toBe(200);
      // A cancelled timeout is still used.
      expect(await used(f)).toMatchObject({ a: true });
      const again = await send(f, 'start', body({ seq: 3 }), 'req-1076-a3');
      expect(again.status).toBe(409);
      expect(await again.json()).toMatchObject({ code: 'INVALID_STATE' });
      expect(await live(f)).toMatchObject({ timeoutEnd: null, lastTapSeq: 2 });
      // The other player still has theirs.
      expect((await send(f, 'start', body({ seq: 3, player: 'B' }), 'req-1076-b1')).status).toBe(200);
      expect(await used(f)).toEqual({ a: true, b: true, version: 1 });
    } finally {
      await cleanup();
    }
  });

  it('SCO-009 AC5: taking back a used timeout makes it available again, ends its running countdown and writes timeout.remove with the side and no names', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      expect((await send(f, 'start', body(), 'req-1076-r1')).status).toBe(200);
      const res = await send(f, 'remove', body({ seq: 2 }), 'req-1076-r2');
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ timeout: { seq: 2, timeoutEndsAt: null, timeoutUsed: { A: false, B: false } } });
      expect(await used(f)).toEqual({ a: false, b: false, version: 1 });
      expect(await live(f)).toMatchObject({ timeoutEnd: null, lastTapSeq: 2 });
      const [entry] = await db.select().from(auditEntries).where(and(eq(auditEntries.matchId, f.id), eq(auditEntries.what, 'timeout.remove')));
      expect(entry.after).toMatchObject({ player: 'A', timeoutUsed: { A: false, B: false } });
      expect(JSON.stringify([entry.before, entry.after])).not.toMatch(/Jozef|Mária/);
      // Available again: the player can start it once more.
      expect((await send(f, 'start', body({ seq: 3 }), 'req-1076-r3')).status).toBe(200);
    } finally {
      await cleanup();
    }
  });

  it('SCO-009 AC5: taking back a timeout that is not used is 409 INVALID_STATE; one without the player is 400', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const res = await send(f, 'remove', body({ player: 'B' }), 'req-1076-n1');
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'INVALID_STATE' });
      expect((await send(f, 'remove', { version: 1, seq: 1, deviceId: 'device-1' }, 'req-1076-n2')).status).toBe(400);
      expect(await live(f)).toMatchObject({ lastTapSeq: 0 });
    } finally {
      await cleanup();
    }
  });

  it('SCO-009 AC7: Undo takes back points only; a used timeout stays used', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      const tap = await f.app.request(`/api/referee/matches/${f.id}/tap`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: f.cookie, 'x-request-id': 'req-1076-u1' },
        body: JSON.stringify({ version: 1, seq: 1, deviceId: 'device-1', player: 'A' }),
      });
      expect(tap.status).toBe(200);
      expect((await send(f, 'start', body({ seq: 2 }), 'req-1076-u2')).status).toBe(200);
      const undo = await f.app.request(`/api/referee/matches/${f.id}/undo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', cookie: f.cookie, 'x-request-id': 'req-1076-u3' },
        body: JSON.stringify({ version: 1, seq: 3, deviceId: 'device-1' }),
      });
      expect(undo.status).toBe(200);
      expect(await used(f)).toMatchObject({ a: true });
      expect(await live(f)).toMatchObject({ pointsA: 0 });
    } finally {
      await cleanup();
    }
  });
});

describe('SCO-009 item 8 (#1086): the live row holds whose timeout runs', () => {
  it('SCO-009 item 8: start sets timeout_player to the player; cancel clears it', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      expect((await send(f, 'start', body({ player: 'B' }), 'req-1086-s')).status).toBe(200);
      expect(await live(f)).toMatchObject({ timeoutPlayer: 'B' });
      expect((await send(f, 'cancel', body({ seq: 2 }), 'req-1086-c')).status).toBe(200);
      expect(await live(f)).toMatchObject({ timeoutPlayer: null, timeoutEnd: null });
    } finally {
      await cleanup();
    }
  });

  it('SCO-009 item 8: with both timeouts used, taking back the running one ends it and clears the player; taking back the other leaves it running', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      // A used its timeout earlier (cancelled); B's countdown runs now.
      expect((await send(f, 'start', body({ player: 'A' }), 'req-1086-a1')).status).toBe(200);
      expect((await send(f, 'cancel', body({ seq: 2 }), 'req-1086-a2')).status).toBe(200);
      expect((await send(f, 'start', body({ player: 'B', seq: 3 }), 'req-1086-b1')).status).toBe(200);
      // Taking back A's (not running) leaves B's countdown and player as they are.
      expect((await send(f, 'remove', body({ player: 'A', seq: 4 }), 'req-1086-a3')).status).toBe(200);
      const still = await live(f);
      expect(still.timeoutPlayer).toBe('B');
      expect(still.timeoutEnd).not.toBeNull();
      // Taking back B's ends it.
      expect((await send(f, 'remove', body({ player: 'B', seq: 5 }), 'req-1086-b2')).status).toBe(200);
      expect(await live(f)).toMatchObject({ timeoutPlayer: null, timeoutEnd: null });
    } finally {
      await cleanup();
    }
  });

  it('SCO-009 item 8: the column takes only A or B (check constraint)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const f = await setup(db);
      await expect(db.execute(sql`update live_match_states set timeout_player = 'C' where match_id = ${f.id}`)).rejects.toThrow();
    } finally {
      await cleanup();
    }
  });
});
