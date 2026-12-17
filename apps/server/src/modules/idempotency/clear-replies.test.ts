import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { createTestDatabase } from '../../lib/test-db.js';
import { idempotencyRequests } from './schema.js';
import { clearRepliesMentioning, createIdempotencyService, openStoredReply, REPLY_RETENTION_MS, ROUTE_ENDINGS_WITHOUT_PLAYERS } from './service.js';
import { ENCRYPTED_PREFIX, encryptReply, replyAad } from './crypto.js';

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
      // Without decrypting: a base64url body has no space, quote or brace (a chance-free check, as in import-save).
      expect(mention.responseBody.slice(ENCRYPTED_PREFIX.length)).toMatch(/^[A-Za-z0-9_-]+$/);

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

  it('PLT-001 AC2 & PRV-004 AC1: a 409 tap reply that names the player is cleared; a successful tap reply is skipped', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const tapRoute = 'POST /api/referee/matches/00000000-0000-4000-8000-000000000002/tap';
      // A 409 tap reply is {code, match}: its match carries playerAId, playerBId and winnerId.
      const conflictBody = JSON.stringify({ code: 'CONFLICT', match: { id: 'm-not-real', playerAId: ID, playerBId: OTHER, winnerId: null } });
      const tapConflict = encryptReply(replyAad('tap-409', tapRoute, 409), JSON.stringify({ body: conflictBody }));
      await db.insert(idempotencyRequests).values({ requestId: 'tap-409', route: tapRoute, status: 409, responseBody: tapConflict });
      // A successful tap reply holds match state only; it is not opened (skipped by design).
      const tapOk = encryptReply(replyAad('tap-200', tapRoute, 200), JSON.stringify({ body: JSON.stringify({ match: { id: 'm-not-real', playerAId: ID } }) }));
      await db.insert(idempotencyRequests).values({ requestId: 'tap-200', route: tapRoute, status: 200, responseBody: tapOk });

      expect(await clearRepliesMentioning(db, ID)).toEqual({ cleared: 1, unreadable: 0 });
      const [conflict] = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, 'tap-409'));
      expect(await openStoredReply(db, conflict, tapRoute)).toMatchObject({ kind: 'reply', status: 409, body: { cleared: true } });
      const [ok] = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, 'tap-200'));
      expect(ok.responseBody).toBe(tapOk);
    } finally {
      await cleanup();
    }
  });

  it('PLT-001 AC2: 20,000 tap replies are skipped and 5,000 other encrypted replies are opened in a few seconds', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      expect(ROUTE_ENDINGS_WITHOUT_PLAYERS).toContain('/tap');
      const tapRoute = 'POST /api/referee/matches/00000000-0000-4000-8000-000000000001/tap';
      // Tap rows hold unreadable text on purpose: if they were opened they would be counted as unreadable.
      await db.execute(`insert into idempotency_requests (request_id, route, status, response_body)
        select 'tap-' || g, '${tapRoute}', 200, 'enc1.not-a-real-ciphertext' from generate_series(1, 20000) g` as never);
      const rows = Array.from({ length: 5000 }, (_, i) => {
        const requestId = `other-${i}`;
        const body = JSON.stringify({ player: { id: i === 4321 ? ID : `00000000-0000-4000-8000-${String(i).padStart(12, '0')}` } });
        const responseBody = encryptReply(replyAad(requestId, ROUTE, 201), JSON.stringify({ body }));
        return { requestId, route: ROUTE, status: 201, responseBody };
      });
      for (let i = 0; i < rows.length; i += 1000) await db.insert(idempotencyRequests).values(rows.slice(i, i + 1000));

      const started = performance.now();
      const result = await clearRepliesMentioning(db, ID);
      const ms = Math.round(performance.now() - started);
      console.log(`clearRepliesMentioning over 25,000 rows (20,000 tap, 5,000 other): ${ms} ms`);
      expect(result).toEqual({ cleared: 1, unreadable: 0 });
      expect(ms).toBeLessThan(10_000);
      const [row] = await db.select().from(idempotencyRequests).where(eq(idempotencyRequests.requestId, 'other-4321'));
      expect(await openStoredReply(db, row, ROUTE)).toMatchObject({ body: { cleared: true } });
    } finally {
      await cleanup();
    }
  });
});
