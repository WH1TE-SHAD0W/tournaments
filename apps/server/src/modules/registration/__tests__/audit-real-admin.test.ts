import { theTournamentId } from '../../../lib/test-tournament.js';
import { randomUUID } from 'node:crypto';
import pkg from 'pg';
import { eq } from 'drizzle-orm';
import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { getOrCreateTournament } from '../../tournament/service.js';
import { divisions } from '../../divisions/schema.js';
import { groups, groupMemberships } from '../../divisions/group-schema.js';
import { auditEntries } from '../../audit/schema.js';
import { players } from '../schema.js';

// #763: the registration admin routes audit the signed-in admin; an edit locks the player row first (REG-005),
// saves a player whose age and sex were removed after the event (PRV-003) and ignores outer spaces in an unchanged
// phone or email.

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];

async function signIn(db: Db, email: string): Promise<string> {
  const auth = createAuth(db);
  await auth.api.signUpEmail({ body: { email, password: 'Password123!', name: 'Test Admin' }, asResponse: false });
  await db.update(user).set({ role: 'platform_admin', emailVerified: true }).where(eq(user.email, email));
  const res = await auth.api.signInEmail({ body: { email, password: 'Password123!' }, asResponse: true });
  return res.headers.get('set-cookie') || '';
}

function caller(app: ReturnType<typeof createApp>, cookie: string) {
  return (method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      headers: { 'Content-Type': 'application/json', 'x-request-id': randomUUID(), Cookie: cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
}

async function insertPlayer(db: Db, values: Partial<typeof players.$inferInsert> = {}): Promise<string> {
  const id = randomUUID();
  await db.insert(players).values({ tournamentId: theTournamentId,
    id,
    name: 'Jozef Horváth',
    age: 40,
    sex: 'M',
    status: 'active',
    source: 'admin',
    personalTokenHash: `test-token-not-real-${id}`,
    ...values,
  });
  return id;
}

async function stored(db: Db, id: string) {
  const [row] = await db.select().from(players).where(eq(players.id, id));
  return row;
}

describe('#763 ADM-005 AC1 / REG-007 AC3: the audit names the admin who did it', () => {
  it('ADM-005 AC1: two admins each add, edit, accept and import; every entry names the admin who made that request', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const editA = await insertPlayer(db, { name: 'Mária Kováčová', sex: 'F' });
      const editB = await insertPlayer(db, { name: 'Peter Novák' });
      const pendingA = await insertPlayer(db, { name: 'Lucia Szabová', sex: 'F', status: 'pending', source: 'qr' });
      const pendingB = await insertPlayer(db, { name: 'Martin Tóth', status: 'pending', source: 'qr' });

      const app = createApp({ db });
      const adminA = 'admin-a@example.test';
      const adminB = 'admin-b@example.test';
      const a = caller(app, await signIn(db, adminA));
      const b = caller(app, await signIn(db, adminB));

      // Interleaved, so a fixed or cached actor cannot pass.
      expect((await a('POST', '/api/admin/players', { name: 'Zuzana Balážová', age: 27, sex: 'F' })).status).toBe(201);
      expect((await b('POST', '/api/admin/players', { name: 'Ľubomír Hudák', age: 33, sex: 'M' })).status).toBe(201);
      expect((await b('PATCH', `/api/admin/players/${editB}`, { name: 'Peter Novák ml.' })).status).toBe(200);
      expect((await a('PATCH', `/api/admin/players/${editA}`, { age: 41 })).status).toBe(200);
      expect((await a('POST', `/api/admin/players/${pendingA}/accept`)).status).toBe(200);
      expect((await b('POST', `/api/admin/players/${pendingB}/accept`)).status).toBe(200);
      expect((await b('POST', '/api/admin/players/import/execute', { content: 'Rastislav Šimko,30,M' })).status).toBe(201);
      expect((await a('POST', '/api/admin/players/import/execute', { content: 'Katarína Vargová,25,F' })).status).toBe(201);

      const entries = await db.select().from(auditEntries);
      const whoOf = (what: string, playerId?: string) =>
        entries.filter((e) => e.what === what && (playerId === undefined || e.playerId === playerId)).map((e) => e.who).sort();

      expect(whoOf('player.add_admin')).toEqual([adminA, adminB]);
      expect(whoOf('player.edit', editA)).toEqual([adminA]);
      expect(whoOf('player.edit', editB)).toEqual([adminB]);
      expect(whoOf('player.accept', pendingA)).toEqual([adminA]);
      expect(whoOf('player.accept', pendingB)).toEqual([adminB]);
      expect(whoOf('player.import')).toEqual([adminA, adminB]);
      // The setup's default divisions are written by the system; every player entry names an admin.
      for (const entry of entries.filter((e) => e.what.startsWith('player.'))) {
        expect([adminA, adminB]).toContain(entry.who);
      }
    } finally {
      await cleanup();
    }
  });
});

describe('#763 REG-005: an edit locks the player row first', () => {
  it('REG-005: a withdrawal held open on a second connection is not undone by an edit that sets the player active', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    const holder = new pkg.Client({ connectionString });
    await holder.connect();
    try {
      await getOrCreateTournament(db);
      await db.insert(divisions).values({ id: 'div-a', tournamentId: theTournamentId, name: 'Muži A', stage: 'started' });
      await db.insert(groups).values({ id: 'grp-a', divisionId: 'div-a', name: 'A', locked: false });
      const id = await insertPlayer(db, { divisionId: 'div-a' });
      await db.insert(groupMemberships).values({ id: randomUUID(), groupId: 'grp-a', playerId: id, position: 1 });

      const patch = caller(createApp({ db }), await signIn(db, 'admin-lock@example.test'));

      // The withdrawal's transaction (a locked division keeps the group place) holds the row, not yet committed.
      await holder.query('BEGIN');
      await holder.query(`UPDATE players SET status = 'withdrawn', updated_at = now() WHERE id = $1`, [id]);

      const pending = patch('PATCH', `/api/admin/players/${id}`, { name: 'Jozef Horváth st.', status: 'active' });
      // Wait until the edit is queued behind the withdrawal's row lock.
      for (let i = 0; i < 100; i += 1) {
        const res = await holder.query(
          `SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND datname = current_database()`,
        );
        if (res.rows[0].n > 0) break;
        await new Promise((r) => setTimeout(r, 20));
      }
      await holder.query('COMMIT');

      const res = await pending;
      // The edit read the committed withdrawal: a withdrawn player with a group place cannot be made active.
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ code: 'INVALID_STATE', field: 'status' });
      const row = await stored(db, id);
      expect(row.status).toBe('withdrawn');
      expect(row.name).toBe('Jozef Horváth');
      expect((await db.select().from(auditEntries).where(eq(auditEntries.what, 'player.edit'))).length).toBe(0);
    } finally {
      await holder.end().catch(() => undefined);
      await cleanup();
    }
  });

  it('REG-005: an edit that waited for a withdrawal keeps the withdrawal and audits the status it found', async () => {
    const { db, connectionString, cleanup } = await createTestDatabase();
    const holder = new pkg.Client({ connectionString });
    await holder.connect();
    try {
      await getOrCreateTournament(db);
      const id = await insertPlayer(db);
      const patch = caller(createApp({ db }), await signIn(db, 'admin-lock2@example.test'));

      await holder.query('BEGIN');
      await holder.query(`UPDATE players SET status = 'withdrawn', updated_at = now() WHERE id = $1`, [id]);
      const pending = patch('PATCH', `/api/admin/players/${id}`, { name: 'Jozef Horváth st.' });
      for (let i = 0; i < 100; i += 1) {
        const res = await holder.query(
          `SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND datname = current_database()`,
        );
        if (res.rows[0].n > 0) break;
        await new Promise((r) => setTimeout(r, 20));
      }
      await holder.query('COMMIT');

      expect((await pending).status).toBe(200);
      const row = await stored(db, id);
      expect(row.status).toBe('withdrawn');
      expect(row.name).toBe('Jozef Horváth st.');
      const [entry] = await db.select().from(auditEntries).where(eq(auditEntries.what, 'player.edit'));
      // Read under the lock: the "before" is the withdrawn record, not the stale active one.
      expect((entry.before as { status: string }).status).toBe('withdrawn');
    } finally {
      await holder.end().catch(() => undefined);
      await cleanup();
    }
  });
});

describe('#763 PRV-003: a player whose age and sex were removed can still be edited', () => {
  it('PRV-003 AC1: a player without age and sex is renamed when the form sends them back empty (null or blank)', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const id = await insertPlayer(db, { age: null, sex: null });
      const patch = caller(createApp({ db }), await signIn(db, 'admin-prv@example.test'));

      const withNull = await patch('PATCH', `/api/admin/players/${id}`, { name: 'Jozef Horváth st.', age: null, sex: null });
      expect(withNull.status).toBe(200);
      const withBlank = await patch('PATCH', `/api/admin/players/${id}`, { name: 'Jozef Horváth ml.', age: '', sex: '' });
      expect(withBlank.status).toBe(200);
      const withoutFields = await patch('PATCH', `/api/admin/players/${id}`, { name: 'Jozef Horváth' });
      expect(withoutFields.status).toBe(200);

      const row = await stored(db, id);
      expect(row.name).toBe('Jozef Horváth');
      expect(row.age).toBeNull();
      expect(row.sex).toBeNull();
    } finally {
      await cleanup();
    }
  });

  it('PRV-003 AC1: an edit that sends age and sex back unchanged leaves them alone, even an older value the form no longer offers', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const id = await insertPlayer(db, { age: 40, sex: 'male' });
      const patch = caller(createApp({ db }), await signIn(db, 'admin-prv2@example.test'));

      const res = await patch('PATCH', `/api/admin/players/${id}`, { name: 'Ján Novák', age: 40, sex: 'male' });
      expect(res.status).toBe(200);
      const row = await stored(db, id);
      expect(row.name).toBe('Ján Novák');
      expect(row.age).toBe(40);
      expect(row.sex).toBe('male');
    } finally {
      await cleanup();
    }
  });

  it('PRV-003 AC1: a changed age or sex still meets the add form limits, and an edit cannot empty a stored age or sex', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const id = await insertPlayer(db, { age: 40, sex: 'M' });
      const empty = await insertPlayer(db, { name: 'Mária Kováčová', age: null, sex: null });
      const patch = caller(createApp({ db }), await signIn(db, 'admin-prv3@example.test'));
      const expectRefused = async (playerId: string, body: unknown, field: string) => {
        const res = await patch('PATCH', `/api/admin/players/${playerId}`, body);
        expect(res.status).toBe(400);
        expect(await res.json()).toMatchObject({ code: 'VALIDATION_ERROR', field });
      };

      await expectRefused(id, { age: null }, 'age');
      await expectRefused(id, { sex: '' }, 'sex');
      await expectRefused(id, { age: 3 }, 'age');
      await expectRefused(id, { age: 101 }, 'age');
      await expectRefused(id, { sex: 'male' }, 'sex');
      expect((await patch('PATCH', `/api/admin/players/${id}`, { age: 100, sex: 'F' })).status).toBe(200);
      // Giving an age and sex back to a player who had none is a change, checked like one.
      await expectRefused(empty, { age: 3 }, 'age');
      expect((await patch('PATCH', `/api/admin/players/${empty}`, { age: 4, sex: 'other' })).status).toBe(200);

      expect(await stored(db, id)).toMatchObject({ age: 100, sex: 'F' });
      expect(await stored(db, empty)).toMatchObject({ age: 4, sex: 'other' });
    } finally {
      await cleanup();
    }
  });
});

describe('#763 REG-002 AC1: an unchanged phone or email is compared without outer spaces', () => {
  it('REG-002 AC1: a stored phone and email with outer spaces, sent back as they are, are accepted and left as stored', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      // Older data: stored untrimmed, and too short for today's phone limit.
      const id = await insertPlayer(db, { phone: ' 0901 ', email: ' jozef.horvath@example ' });
      const patch = caller(createApp({ db }), await signIn(db, 'admin-contact@example.test'));

      const res = await patch('PATCH', `/api/admin/players/${id}`, { name: 'Jozef Horváth st.', phone: ' 0901 ', email: ' jozef.horvath@example ' });
      expect(res.status).toBe(200);
      const trimmed = await patch('PATCH', `/api/admin/players/${id}`, { phone: '0901', email: 'jozef.horvath@example' });
      expect(trimmed.status).toBe(200);

      const row = await stored(db, id);
      expect(row.name).toBe('Jozef Horváth st.');
      expect(row.phone).toBe(' 0901 ');
      expect(row.email).toBe(' jozef.horvath@example ');

      // A changed value is still checked.
      const changed = await patch('PATCH', `/api/admin/players/${id}`, { phone: '0902' });
      expect(changed.status).toBe(400);
      expect(await changed.json()).toMatchObject({ code: 'VALIDATION_ERROR', field: 'phone' });
    } finally {
      await cleanup();
    }
  });
});

// The edit's audit entry carries the player's record before and after (PRV-004 anonymises it on delete), never a
// token hash or the registration key (ADM-005 AC3).
describe('#763 ADM-005 AC3: the edit audit holds no secret', () => {
  it('ADM-005 AC3: the player.edit entry holds no personal-link token hash', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await getOrCreateTournament(db);
      const id = await insertPlayer(db, { age: null, sex: null });
      const patch = caller(createApp({ db }), await signIn(db, 'admin-audit@example.test'));
      expect((await patch('PATCH', `/api/admin/players/${id}`, { name: 'Jozef Horváth st.', age: null, sex: null })).status).toBe(200);
      const [entry] = await db.select().from(auditEntries).where(eq(auditEntries.what, 'player.edit'));
      const text = JSON.stringify([entry.before, entry.after]);
      expect(text).not.toContain('test-token-not-real');
      expect(text).not.toMatch(/personalToken/i);
    } finally {
      await cleanup();
    }
  });
});
