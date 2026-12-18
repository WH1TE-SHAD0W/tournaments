import { and, asc, eq } from 'drizzle-orm';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { auditService } from '../audit/service.js';
import { user } from './schema.js';

/** One account waiting for approval, as a platform admin sees it (ADM-010 item 2). */
export interface PendingAccount {
  id: string;
  email: string;
  name: string;
  createdAt: string;
}

/**
 * ADM-010 item 2: organiser accounts that wait for approval, oldest first (then by id, so the order
 * is stable). Default: only accounts that verified their email are listed; an unverified one cannot
 * sign in yet, and an unanswered sign-up never fills the list.
 */
export async function listPendingAccounts(db: Db): Promise<PendingAccount[]> {
  const rows = await db
    .select({ id: user.id, email: user.email, name: user.name, createdAt: user.createdAt })
    .from(user)
    .where(and(eq(user.role, 'organiser'), eq(user.approvalStatus, 'pending'), eq(user.emailVerified, true)))
    .orderBy(asc(user.createdAt), asc(user.id));
  return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
}

/**
 * ADM-010 items 2 and 4, ADM-009 item 4: a platform admin approves or rejects a pending organiser
 * account. The change and its audit entry (the platform admin's email, the account id, never a
 * password or token) are one transaction. An unknown id or a platform admin's account: `404`; an
 * account that is no longer pending: `409 INVALID_STATE`.
 */
export async function decideAccount(
  db: Db,
  input: { accountId: string; decision: 'approved' | 'rejected'; adminEmail: string },
): Promise<{ id: string; approvalStatus: 'approved' | 'rejected' }> {
  return db.transaction(async (tx) => {
    const updated = await tx
      .update(user)
      .set({ approvalStatus: input.decision, updatedAt: new Date() })
      .where(and(eq(user.id, input.accountId), eq(user.role, 'organiser'), eq(user.approvalStatus, 'pending')))
      .returning({ id: user.id });
    if (updated.length === 0) {
      const [existing] = await tx
        .select({ id: user.id })
        .from(user)
        .where(and(eq(user.id, input.accountId), eq(user.role, 'organiser')))
        .limit(1);
      throw existing ? new AppError(409, ERROR_CODES.INVALID_STATE) : new AppError(404, ERROR_CODES.NOT_FOUND);
    }
    await auditService.record(tx as unknown as Db, {
      who: input.adminEmail,
      what: input.decision === 'approved' ? 'account.approve' : 'account.reject',
      before: { userId: input.accountId, approvalStatus: 'pending' },
      after: { userId: input.accountId, approvalStatus: input.decision },
    });
    return { id: input.accountId, approvalStatus: input.decision };
  });
}
