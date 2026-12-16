import { and, count, desc, eq, type SQL } from 'drizzle-orm';
import type { Db } from '../../lib/db.js';
import { auditEntries, type AuditEntry } from './schema.js';

export interface AuditRecordInput {
  who: string;
  what: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  matchId?: string | null;
  playerId?: string | null;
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

export interface AuditListFilters {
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
