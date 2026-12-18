import { api } from '@/lib/api';
import { adminKey } from '../admin/admin-api';

/** Cache key of the pending list; under `'admin'`, so a sign-out drops it. */
export const PENDING_ACCOUNTS_KEY = adminKey('accounts', 'pending');

/** One organiser account waiting for approval, as the server lists it (ADM-010 item 2). */
export interface PendingAccount {
  id: string;
  email: string;
  name: string;
  /** ISO time of the sign-up. */
  createdAt: string;
}

export type AccountDecision = 'approve' | 'reject';

/**
 * The verified accounts waiting for approval, oldest first, as the server orders them (ADM-010 items 2 and 7). Platform
 * admins only: an organiser gets `403` (item 3), thrown as an RpcError.
 */
export async function fetchPendingAccounts(): Promise<PendingAccount[]> {
  const res = await api.api.admin.accounts.pending.$get();
  const body = await res.json();
  return body.accounts;
}

/**
 * Approves or rejects one pending account (ADM-010 items 2 and 4; the server writes the audit entry). The typed client
 * adds the request id, so a repeat after a lost answer is done once. An account that is no longer pending answers
 * `409 INVALID_STATE`, an unknown one `404 NOT_FOUND`.
 */
export async function decideAccount(id: string, decision: AccountDecision): Promise<void> {
  const route = api.api.admin.accounts[':id'];
  if (decision === 'approve') await route.approve.$post({ param: { id } });
  else await route.reject.$post({ param: { id } });
}
