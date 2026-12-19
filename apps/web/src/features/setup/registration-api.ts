import { api } from '@/lib/api';
import type { SetupRecord } from './setup-api';

/**
 * Opens or closes the registration window (REG-001, #1226). There is no key: the answer is the tournament's state, and
 * opening a window that is already open changes nothing. The request id is owned by the panel: a lost answer is sent again
 * with the same id, so the server replays its first answer. `expectedVersion` is the version the admin was looking at; a
 * different current version is refused with STALE_VERSION.
 */
export async function sendRegistrationAction(
  registrationAction: 'open' | 'close',
  expectedVersion: string,
  requestId: string,
): Promise<SetupRecord> {
  const res = await api.api.admin.tournament.$patch(
    { json: { registrationAction, expectedVersion } },
    { headers: { 'X-Request-ID': requestId } },
  );
  return (await res.json()) as unknown as SetupRecord;
}
