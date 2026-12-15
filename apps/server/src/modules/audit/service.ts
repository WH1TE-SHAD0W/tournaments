import type { Db } from '../../lib/db.js';
import { auditEntries } from './schema.js';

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
