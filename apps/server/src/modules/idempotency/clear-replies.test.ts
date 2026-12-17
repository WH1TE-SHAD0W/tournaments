import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../lib/test-db.js';
import { idempotencyRequests } from './schema.js';
import { clearRepliesMentioning, createIdempotencyService, openStoredReply, REPLY_RETENTION_MS } from './service.js';
import { ENCRYPTED_PREFIX } from './crypto.js';

const ID = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-2222-4333-8444-555555555555';
const ROUTE = 'POST /api/admin/players';

describe('PLT-001 AC2 & PRV-004 AC1: clearing stored replies that mention a player', () => {
  it('PLT-001 AC2: an encrypted reply that holds the id is opened and cleared; others, old rows, claims and unreadable rows are not', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const service = createIdempotencyService(db);
      await service.checkAndStore('req-mention', ROUTE, async () => ({ status: 201, body: { player: { id: ID.toUpperCase(), name: 'Eva Kráľová' } } }));
      await service.checkAndStore('req-other', ROUTE, async () => ({ status: 201, body: { player: { id: OTHER } } }));
      await service.checkAndStore('req-old', ROUTE, async () => ({ status: 201, body: { player: { id: ID } } }));
      const old = new Date(Date.now() - REPLY_RETENTION_MS - 60_000);
      await db.update(idempotencyRequests).set({ createdAt: old }).where(eq(idempotencyRequests.requestId, 'req-old'));
      await db.insert(idempotencyRequests).values({ requestId: 'req-claim', route: ROUTE, status: 0, responseBody: '' });
      await db.insert(idempotencyRequests).values({ requestId: 'req-bad', route: ROUTE, status: 201, responseBody: `${ENCRYPTED_PREFIX}not-a-real-ciphertext` });
      await db.insert(idempotencyRequests).values({ requestId: 'req-plain', route: ROUTE, status: 201, responseBody: JSON.stringify({ id: ID }) });

      const [mention] = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, 'req-mention'));
      expect(mention.responseBody.startsWith(ENCRYPTED_PREFIX)).toBe(true);
      expect(mention.responseBody).not.toContain('Kr');

      const result = await clearRepliesMentioning(db, ID);
      expect(result).toEqual({ cleared: 2, unreadable: 1 });

      const open = async (requestId: string) => {
        const [row] = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, requestId));
        return { row, opened: await openStoredReply(db, row, ROUTE) };
      };
      const cleared = await open('req-mention');
      expect(cleared.row.responseBody.startsWith(ENCRYPTED_PREFIX)).toBe(true);
      expect(cleared.opened).toMatchObject({ kind: 'reply', status: 201, body: { cleared: true } });
      expect((await open('req-plain')).opened).toMatchObject({ body: { cleared: true } });
      expect((await open('req-other')).opened).toMatchObject({ body: { player: { id: OTHER } } });
      // older than 48 hours: pruning removes it, so it is not searched
      expect((await open('req-old')).opened).toMatchObject({ body: { player: { id: ID } } });
      const [claim] = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, 'req-claim'));
      expect(claim.status).toBe(0);
    } finally {
      await cleanup();
    }
  });
});
