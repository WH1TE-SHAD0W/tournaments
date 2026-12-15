import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { auditEntries } from '../schema.js';
import { createAuditService } from '../service.js';

describe('ADM-005 AC3 & PLT-001 AC4: Audit service and redaction', () => {
  it('ADM-005 AC3: should redact tokens, PINs, and registration keys from audit before and after records', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const audit = createAuditService();

      await audit.record(db, {
        who: 'admin@tournaments.sk',
        what: 'player.update',
        before: {
          name: 'Ján Novák',
          token: 'secret-token-123',
          pin: '1234',
          registrationKey: 'reg-key-xyz',
        },
        after: {
          name: 'Ján Novák Updated',
          token: 'secret-token-123',
          pin: '5678',
          registrationKey: 'reg-key-xyz',
        },
      });

      const entries = await db.select().from(auditEntries);
      expect(entries).toHaveLength(1);
      const entry = entries[0];

      const before = entry.before as Record<string, unknown>;
      const after = entry.after as Record<string, unknown>;

      expect(before.name).toBe('Ján Novák');
      expect(before.token).toBe('[REDACTED]');
      expect(before.pin).toBe('[REDACTED]');
      expect(before.registrationKey).toBe('[REDACTED]');

      expect(after.name).toBe('Ján Novák Updated');
      expect(after.token).toBe('[REDACTED]');
      expect(after.pin).toBe('[REDACTED]');
      expect(after.registrationKey).toBe('[REDACTED]');
    } finally {
      await cleanup();
    }
  });
});
