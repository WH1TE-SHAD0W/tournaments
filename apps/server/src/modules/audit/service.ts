import { and, count, desc, eq, or, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import type { Db } from '../../lib/db.js';
import { auditEntries, type AuditEntry } from './schema.js';

export interface AuditRecordInput {
  who: string;
  what: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  matchId?: string | null;
  playerId?: string | null;
  /**
   * The tournament the entry is about (ADM-011 item 5). Left out, it is the tournament of the entry's match,
   * else of its player, read in the same INSERT; an entry with neither (a platform entry such as a sign-up,
   * ADM-009 item 4) has none. A route that acts on a tournament without a match or player passes it.
   */
  tournamentId?: string | null;
  /** Only to find the tournament when no match or player is named (not stored): the division the entry is about. */
  divisionId?: string | null;
}

/** The tournament of `entry`: given, or read from its match, then its player, inside the INSERT (no extra round trip). */
function entryTournament(entry: AuditRecordInput): string | SQL | null {
  if (entry.tournamentId) return entry.tournamentId;
  const reads: SQL[] = [];
  if (entry.matchId) {
    reads.push(sql`(SELECT d.tournament_id FROM matches m JOIN divisions d ON d.id = m.division_id WHERE m.id = ${entry.matchId})`);
  }
  if (entry.playerId) reads.push(sql`(SELECT p.tournament_id FROM players p WHERE p.id = ${entry.playerId})`);
  if (entry.divisionId) reads.push(sql`(SELECT d.tournament_id FROM divisions d WHERE d.id = ${entry.divisionId})`);
  if (reads.length === 0) return null;
  return reads.length === 1 ? reads[0] : sql`COALESCE(${sql.join(reads, sql`, `)})`;
}

const SENSITIVE_KEYS = ['token', 'pin', 'registrationKey', 'regKey', 'secret', 'password', 'key'];

function redactValue(key: string, value: unknown): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  const lowerKey = key.toLowerCase();
  for (const sens of SENSITIVE_KEYS) {
    if (lowerKey.includes(sens)) {
      return '[REDACTED]';
    }
  }
  if (typeof value === 'object') {
    if (Array.isArray(value)) {
      return value.map((item) => (typeof item === 'object' && item !== null ? redactObject(item as Record<string, unknown>) : item));
    }
    return redactObject(value as Record<string, unknown>);
  }
  return value;
}

function redactObject(obj: Record<string, unknown>): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    sanitized[k] = redactValue(k, v);
  }
  return sanitized;
}

export interface AuditService {
  record(txOrDb: Db, entry: AuditRecordInput): Promise<void>;
}

export function createAuditService(): AuditService {
  return {
    async record(txOrDb, entry) {
      const sanitizedBefore = entry.before ? redactObject(entry.before) : undefined;
      const sanitizedAfter = entry.after ? redactObject(entry.after) : undefined;

      await txOrDb.insert(auditEntries).values({
        tournamentId: entryTournament(entry),
        who: entry.who,
        what: entry.what,
        before: sanitizedBefore ?? null,
        after: sanitizedAfter ?? null,
        matchId: entry.matchId ?? undefined,
        playerId: entry.playerId ?? undefined,
      });
    },
  };
}

export const auditService = createAuditService();

/** The "after" of a player's latest entry of one kind, or null: what an action did, for the action that takes it back. */
export async function latestPlayerEntry(db: Pick<Db, 'select'>, playerId: string, what: string): Promise<Record<string, unknown> | null> {
  const [row] = await db
    .select({ after: auditEntries.after })
    .from(auditEntries)
    .where(and(eq(auditEntries.playerId, playerId), eq(auditEntries.what, what)))
    .orderBy(desc(auditEntries.createdAt), desc(auditEntries.id))
    .limit(1);
  return (row?.after as Record<string, unknown> | null) ?? null;
}

export interface AuditListFilters {
  /** ADM-011 item 5: only this tournament's entries. Left out (the old mount, platform admins), every entry. */
  tournamentId?: string;
  matchId?: string;
  playerId?: string;
  kind?: string;
  limit: number;
  offset: number;
}

export interface AuditListResult {
  entries: AuditEntry[];
  total: number;
  limit: number;
  offset: number;
}

/** ADM-005 AC2: newest first, paged; ties on created_at broken by id so pages are stable. */
export async function listAuditEntries(db: Db, filters: AuditListFilters): Promise<AuditListResult> {
  const conditions: SQL[] = [];
  if (filters.tournamentId) conditions.push(eq(auditEntries.tournamentId, filters.tournamentId));
  if (filters.matchId) conditions.push(eq(auditEntries.matchId, filters.matchId));
  if (filters.playerId) conditions.push(eq(auditEntries.playerId, filters.playerId));
  if (filters.kind) conditions.push(eq(auditEntries.what, filters.kind));
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const entries = await db
    .select()
    .from(auditEntries)
    .where(where)
    .orderBy(desc(auditEntries.createdAt), desc(auditEntries.id))
    .limit(filters.limit)
    .offset(filters.offset);
  const [totalRow] = await db.select({ value: count() }).from(auditEntries).where(where);

  return { entries, total: Number(totalRow?.value ?? 0), limit: filters.limit, offset: filters.offset };
}

/** What identifies one player inside audit entries (PRV-004). Values are compared, never logged. */
export interface AuditSubject {
  playerId: string;
  name: string;
  phone: string | null;
  email: string | null;
}

/** Stored in place of the before/after copies of an entry about a deleted player. */
export const ANONYMISED_AUDIT_MARKER = { anonymised: true } as const;

// A nickname (REG-008) is only ever stored inside its player's own record, beside the id, so it is removed there and never
// searched for by its text: it is free text and may equal another player's real name or a stored word such as `active`.
const PERSONAL_KEYS = new Set(['nickname', 'age', 'sex', 'phone', 'email', 'personalTokenHash', 'personalTokenEncrypted']);

function sameText(a: unknown, b: string | null): boolean {
  return typeof a === 'string' && b !== null && b.trim() !== '' && a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * Replaces the subject's data inside one JSON value: an object that is the subject's record (its `id` or
 * `playerId` is the subject's id) gets the placeholder name and loses nickname, age, sex, phone, email and token hash;
 * any string equal to the subject's name becomes the placeholder; one equal to their phone or email becomes null.
 */
function scrubJson(value: unknown, subject: AuditSubject, placeholder: string): unknown {
  if (Array.isArray(value)) return value.map((v) => scrubJson(v, subject, placeholder));
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const isSubject = obj.id === subject.playerId || obj.playerId === subject.playerId;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (isSubject && PERSONAL_KEYS.has(k)) {
        if (!k.startsWith('personalToken')) out[k] = null;
        continue;
      }
      if (isSubject && k === 'name') {
        out[k] = placeholder;
        continue;
      }
      out[k] = scrubJson(v, subject, placeholder);
    }
    return out;
  }
  if (sameText(value, subject.name)) return placeholder;
  if (sameText(value, subject.phone) || sameText(value, subject.email)) return null;
  return value;
}

/**
 * PRV-004 item 1: anonymises every audit entry that holds one player's data, in the caller's transaction.
 * An entry about the player (its `player_id`) keeps who, what and when; its before/after copies become
 * ANONYMISED_AUDIT_MARKER, and `player_id` is cleared when `keepPlayerId` is false (the record is gone).
 * Any other entry that mentions the player's id, name, phone or email keeps its content with that player's
 * data replaced (scrubJson). Returns how many entries changed; never returns or logs their content.
 */
export async function anonymiseAuditEntries(
  tx: Db,
  subject: AuditSubject,
  options: { placeholder: string; keepPlayerId: boolean },
): Promise<number> {
  const needles = [subject.playerId, subject.name, subject.phone, subject.email]
    .filter((v): v is string => typeof v === 'string' && v.trim() !== '')
    .map((v) => v.trim());
  // Stored values are as entered, so an exact search finds them (a case-insensitive lower() would depend on the collation).
  const mentions = (col: SQLWrapper) => or(...needles.map((n) => sql`strpos(${col}::text, ${n}) > 0`));
  const rows = await tx
    .select()
    .from(auditEntries)
    .where(or(eq(auditEntries.playerId, subject.playerId), mentions(auditEntries.before), mentions(auditEntries.after)));

  let changed = 0;
  for (const row of rows) {
    const about = row.playerId === subject.playerId;
    const before = row.before === null ? null : about ? ANONYMISED_AUDIT_MARKER : scrubJson(row.before, subject, options.placeholder);
    const after = row.after === null ? null : about ? ANONYMISED_AUDIT_MARKER : scrubJson(row.after, subject, options.placeholder);
    const playerId = about && !options.keepPlayerId ? null : row.playerId;
    await tx.update(auditEntries).set({ before, after, playerId }).where(eq(auditEntries.id, row.id));
    changed += 1;
  }
  return changed;
}

/** A player whose age, sex, phone and email are removed after the event (PRV-003). */
export interface EventDataSubject {
  playerId: string;
  phone: string | null;
  email: string | null;
}

const EVENT_DATA_KEYS = new Set(['age', 'sex', 'phone', 'email']);

/**
 * Nulls age, sex, phone and email inside one JSON value. `everywhere`: in every object (the entry is about
 * one of the subjects, so its copies are their records); otherwise only in an object whose `id` or
 * `playerId` is a subject's. Any string equal to a subject's phone or email becomes null. Names stay.
 */
function stripEventData(value: unknown, ids: ReadonlySet<string>, contacts: ReadonlySet<string>, everywhere: boolean): unknown {
  if (Array.isArray(value)) return value.map((v) => stripEventData(v, ids, contacts, everywhere));
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const isSubject = everywhere || (typeof obj.id === 'string' && ids.has(obj.id)) || (typeof obj.playerId === 'string' && ids.has(obj.playerId));
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      out[k] = isSubject && EVENT_DATA_KEYS.has(k) ? null : stripEventData(v, ids, contacts, everywhere);
    }
    return out;
  }
  if (typeof value === 'string' && contacts.has(value.trim().toLowerCase())) return null;
  return value;
}

/**
 * PRV-003 item 1 (#438): removes the subjects' age, sex, phone and email from every audit entry that holds
 * them, in the caller's transaction: the entries about them (`player_id`) lose those keys anywhere in their
 * before/after copies; any other entry that mentions a subject's id, phone or email loses that subject's
 * part only. Names, who, what and when stay. Returns how many entries changed; never returns their content.
 */
export async function removeEventDataFromAuditEntries(tx: Db, subjects: readonly EventDataSubject[]): Promise<number> {
  if (subjects.length === 0) return 0;
  const ids = new Set(subjects.map((s) => s.playerId));
  const contactValues = subjects
    .flatMap((s) => [s.phone, s.email])
    .filter((v): v is string => typeof v === 'string' && v.trim() !== '')
    .map((v) => v.trim());
  const contacts = new Set(contactValues.map((v) => v.toLowerCase()));
  const needles = [...ids, ...new Set(contactValues)];
  const mentions = (col: SQLWrapper) => or(...needles.map((n) => sql`strpos(${col}::text, ${n}) > 0`));
  const rows = await tx
    .select()
    .from(auditEntries)
    .where(or(sql`${auditEntries.playerId} in ${[...ids]}`, mentions(auditEntries.before), mentions(auditEntries.after)));

  let changed = 0;
  for (const row of rows) {
    const about = row.playerId !== null && ids.has(row.playerId);
    const before = row.before === null ? null : stripEventData(row.before, ids, contacts, about);
    const after = row.after === null ? null : stripEventData(row.after, ids, contacts, about);
    if (JSON.stringify(before) === JSON.stringify(row.before) && JSON.stringify(after) === JSON.stringify(row.after)) continue;
    await tx
      .update(auditEntries)
      .set({ before: before as AuditEntry['before'], after: after as AuditEntry['after'] })
      .where(eq(auditEntries.id, row.id));
    changed += 1;
  }
  return changed;
}
