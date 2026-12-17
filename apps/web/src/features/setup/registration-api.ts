import type { QueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { adminKey } from '../admin/admin-api';
import type { SetupRecord } from './setup-api';

/**
 * The registration key of the open window (REG-001 item 1). It exists only in this tab's memory: the query cache holds it
 * under a key that starts with `admin`, so a sign-out drops it with the rest (AdminConsole removes every admin query),
 * and a reload leaves it behind. Never in storage, the URL, a log or the audit.
 */
export const registrationKeyKey = adminKey('registration', 'key');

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

/** Keeps the key in memory for the admin screens. Its entry is never collected while the tab lives (only sign-out or a close drops it). */
export function storeShownKey(queryClient: QueryClient, key: string): void {
  queryClient.setQueryDefaults(registrationKeyKey, { gcTime: Infinity });
  queryClient.setQueryData<string | null>(registrationKeyKey, key);
}

/** Drops the key: after a close, or when the screen learns the window is no longer open. */
export function clearShownKey(queryClient: QueryClient): void {
  queryClient.setQueryData<string | null>(registrationKeyKey, null);
}
