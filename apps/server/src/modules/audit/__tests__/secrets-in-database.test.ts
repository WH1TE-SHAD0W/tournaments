import { eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { createAuth } from '../../auth/auth.js';
import { user } from '../../auth/schema.js';
import { createTournamentRoutes } from '../../tournament/routes.js';
import { tournaments } from '../../tournament/schema.js';
import { players } from '../../registration/schema.js';
import { hashPersonalToken } from '../../registration/service.js';
import { hashRegistrationKey } from '../../tournament/service.js';
import { auditEntries } from '../schema.js';

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];

const PIN = '48291736'; // 8 digits: too long to appear in an id or a number by chance
const ADMIN_EMAIL = 'admin@example.test';
const ADMIN_PASSWORD = 'Admin-Pass-9137-Zq!';

/** Column types the scan can read as text (enums and uuids are cast to text). */
const SCANNED_TYPES = new Set(['text', 'character varying', 'character', 'json', 'jsonb', 'USER-DEFINED', 'uuid']);
/** Column types that cannot hold a secret in a form the scan would miss. */
const IGNORED_TYPES = new Set([
  'integer',
  'bigint',
  'smallint',
  'boolean',
  'numeric',
  'real',
  'double precision',
  'date',
  'timestamp with time zone',
  'timestamp without time zone',
]);

/**
 * Every column of every table in the public schema, split into the ones the scan reads and
 * the ones whose type is unknown (bytea, arrays, anything new). Unknown types fail the test
 * with the column's name, so a new kind of column cannot slip by unscanned.
 */
async function columnsByKind(db: Db): Promise<{ scanned: Array<{ table: string; column: string }>; unknown: string[] }> {
  const res = await db.execute(sql`
    SELECT table_name, column_name, data_type
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name IN (SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE')
    ORDER BY table_name, column_name`);
  const scanned: Array<{ table: string; column: string }> = [];
  const unknown: string[] = [];
  for (const r of res.rows as Array<{ table_name: string; column_name: string; data_type: string }>) {
    if (SCANNED_TYPES.has(r.data_type)) scanned.push({ table: r.table_name, column: r.column_name });
    else if (!IGNORED_TYPES.has(r.data_type)) unknown.push(`${r.table_name}.${r.column_name} (${r.data_type})`);
  }
  return { scanned, unknown };
}

async function textColumns(db: Db): Promise<Array<{ table: string; column: string }>> {
  return (await columnsByKind(db)).scanned;
}

/** A secret's plain, base64 (padded and unpadded), base64url and hex forms. */
function forms(label: string, value: string): Record<string, string> {
  const b64 = Buffer.from(value).toString('base64');
  return {
    [label]: value,
    [`${label} (base64)`]: b64,
    [`${label} (base64 no padding)`]: b64.replace(/=+$/, ''),
    [`${label} (base64url)`]: Buffer.from(value).toString('base64url'),
    [`${label} (hex)`]: Buffer.from(value).toString('hex'),
  };
}

/** Where each needle is found: `table.column` (never the value). */
async function findInDatabase(db: Db, needles: Record<string, string>, only?: (table: string) => boolean): Promise<string[]> {
  const found: string[] = [];
  for (const { table, column } of await textColumns(db)) {
    if (only && !only(table)) continue;
    const rows = await db.execute(sql.raw(`SELECT "${column}"::text AS v FROM "${table}" WHERE "${column}" IS NOT NULL`));
    const values = (rows.rows as Array<{ v: string }>).map((r) => r.v);
    for (const [label, needle] of Object.entries(needles)) {
      if (values.some((v) => v.includes(needle))) found.push(`${label} in ${table}.${column}`);
    }
  }
  return found.sort();
}

function tokensIn(body: unknown): string[] {
  const out: string[] = [];
  const walk = (v: unknown, key = '') => {
    if (typeof v === 'string' && /token/i.test(key)) out.push(v);
    else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => walk(x, k));
  };
  walk(body);
  return out;
}

describe('PRV-005 AC1 and ADM-005 AC3: no secret is stored in plain text', () => {
  it('PRV-005 AC1 / ADM-005 AC3: after changing the PIN, opening and rotating the key, registering and signing in, no plain PIN, key, personal token or password is in any text or jsonb column, and no hash is in the audit log', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const app = createApp({ db });
      const noAuth = async (_c: unknown, next: () => Promise<Response | void>) => next();
      const tournamentApp = new Hono().route('/api/tournament', createTournamentRoutes(db, noAuth));
      const patch = async (id: string, body: unknown) => {
        const res = await tournamentApp.request('/api/tournament', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', 'x-request-id': id },
          body: JSON.stringify(body),
        });
        expect(res.status, id).toBe(200);
        return (await res.json()) as { registrationKey?: string };
      };

      // an admin who signs in
      const auth = createAuth(db);
      await auth.api.signUpEmail({ body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD, name: 'Admin Test' }, asResponse: false });
      await db.update(user).set({ role: 'admin', emailVerified: true }).where(eq(user.email, ADMIN_EMAIL));
      const signIn = await auth.api.signInEmail({ body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD }, asResponse: true });
      const cookie = signIn.headers.get('set-cookie') ?? '';
      expect(cookie).not.toBe('');

      // PIN change, key opened and rotated
      await patch('req-pin', { refereePin: PIN });
      const keys = [(await patch('req-open', { registrationAction: 'open' })).registrationKey, (await patch('req-rotate', { registrationAction: 'open' })).registrationKey];
      expect(keys.every((k) => typeof k === 'string' && k.length >= 32)).toBe(true);

      // a player registers with the current key, and the admin adds one by hand
      const registered = await app.request('/api/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-register', 'cf-connecting-ip': '198.51.100.7' },
        body: JSON.stringify({ name: 'Ján Mrkvička', age: 30, sex: 'M', t: keys[1], cfTurnstileToken: 'test-valid-turnstile-token' }),
      });
      expect(registered.status).toBe(201);
      const registeredTokens = tokensIn(await registered.json());
      const added = await app.request('/api/admin/players', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-request-id': 'req-add', Cookie: cookie },
        body: JSON.stringify({ name: 'Žofia Kováčová', age: 29, sex: 'F' }),
      });
      expect(added.status).toBe(201);
      const addedTokens = tokensIn(await added.json());
      expect(registeredTokens.length).toBeGreaterThan(0);
      expect(addedTokens.length).toBeGreaterThan(0);

      // a referee signs in with the PIN
      const referee = await app.request('/api/referee/signin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: PIN }),
      });
      expect(referee.status).toBe(200);

      const secrets: Record<string, string> = {
        ...forms('referee PIN', PIN),
        ...forms('admin password', ADMIN_PASSWORD),
        ...forms('registration key 1', keys[0]!),
        ...forms('registration key 2', keys[1]!),
      };
      [...registeredTokens, ...addedTokens].forEach((t, i) => Object.assign(secrets, forms(`personal token ${i + 1}`, t)));

      // positive control: the scan finds what is there, in text (players.name) and in jsonb (audit)
      const control = await findInDatabase(db, { 'player name': 'Žofia Kováčová', 'other player name': 'Ján Mrkvička' });
      expect(control).toContain('player name in players.name');
      expect(control).toContain('other player name in players.name');
      expect(control.some((c) => c.startsWith('player name in audit_entries.'))).toBe(true);

      // no column of a type the scan cannot read (bytea, arrays, anything new), named if there is one
      expect((await columnsByKind(db)).unknown).toEqual([]);

      // every table, every text and jsonb column, plain values
      expect(await findInDatabase(db, secrets)).toEqual([]);

      // the audit log holds no hash either (ADM-005 AC3)
      const [t] = await db.select().from(tournaments);
      const hashes: Record<string, string> = {
        'PIN hash': t!.refereePinHash,
        'registration key hash': t!.registrationKeyHash!,
        // the FIRST key was rotated away, but its hash must not be in the audit log either
        'first registration key hash': await hashRegistrationKey(keys[0]!),
      };
      (await db.select({ h: players.personalTokenHash }).from(players)).forEach((p, i) => { hashes[`personal token hash ${i + 1}`] = p.h; });
      [...registeredTokens, ...addedTokens].forEach((tok, i) => { hashes[`sha256 of token ${i + 1}`] = hashPersonalToken(tok); });
      const hashForms: Record<string, string> = {};
      Object.entries(hashes).forEach(([label, hash]) => Object.assign(hashForms, forms(label, hash)));
      expect(await findInDatabase(db, hashForms, (table) => table === 'audit_entries')).toEqual([]);

      // the scan really looked at the audit log and found the actions
      const audit = await db.select({ what: auditEntries.what }).from(auditEntries);
      expect(audit.length).toBeGreaterThan(2);
      // and every table with a text column was covered (a new table is covered by itself)
      const tablesScanned = new Set((await textColumns(db)).map((c) => c.table));
      for (const name of ['audit_entries', 'tournaments', 'players', 'idempotency_requests', 'account', 'session']) expect(tablesScanned.has(name), name).toBe(true);
    } finally {
      await cleanup();
    }
  });
});
