import type { QueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { adminKey } from '../admin/admin-api';
import type { SetupRecord } from './setup-api';

/**
 * The registration key of the open window (REG-001 item 1). It exists only in this tab's memory: the query cache holds it
 * under a key that starts with `admin`, and the console's sign-out removes every admin query, so that sign-out drops it. The
 * sign-out button on the sign-in page does not, and an expired session does not either: the key may stay in memory until the
 * tab is reloaded (accepted). A reload always leaves it behind. Never in storage, the URL, a log or the audit.
 */
export const registrationKeyKey = adminKey('registration', 'key');

/** Why the shown key was dropped by the server's check: another admin made a newer code, or closed the window. */
export const registrationDroppedKey = adminKey('registration', 'dropped');
export type RegistrationDropped = 'newer' | 'closed';

/** What the server answers to opening or closing: the tournament's state, plus the new key once, when a window was opened. */
export interface RegistrationReply extends SetupRecord {
  registrationKey?: string;
}

/**
 * Opens (`open`, which always makes a new key and kills the old one) or closes the registration window. The request id is
 * owned by the panel: a lost answer is sent again with the same id, so the server replays the first answer, key included.
 * `expectedVersion` is the version the admin was looking at; a different current version is refused with STALE_VERSION.
 */
export async function sendRegistrationAction(
  registrationAction: 'open' | 'close',
  expectedVersion: string,
  requestId: string,
): Promise<RegistrationReply> {
  const res = await api.api.admin.tournament.$patch(
    { json: { registrationAction, expectedVersion } },
    { headers: { 'X-Request-ID': requestId } },
  );
  return (await res.json()) as unknown as RegistrationReply;
}

/**
 * Asks the public form's check whether the shown key still opens the window (`GET /api/register?t=`). The route is not rate
 * limited (only the registration POST is), so the panel may ask every 30 seconds. A failed request throws: the caller keeps the QR.
 */
export async function checkShownKey(key: string): Promise<{ open: boolean; valid: boolean }> {
  const res = await api.api.register.$get({ query: { t: key } });
  return (await res.json()) as unknown as { open: boolean; valid: boolean };
}

/** Keeps the key in memory for the admin screens. Its entry is never collected while the tab lives (only sign-out or a close drops it). */
export function storeShownKey(queryClient: QueryClient, key: string): void {
  queryClient.setQueryDefaults(registrationKeyKey, { gcTime: Infinity });
  queryClient.setQueryData<string | null>(registrationKeyKey, key);
}

/** Drops the key: after a close, or when the server's check says the key no longer opens the window. */
export function clearShownKey(queryClient: QueryClient): void {
  queryClient.setQueryData<string | null>(registrationKeyKey, null);
}
