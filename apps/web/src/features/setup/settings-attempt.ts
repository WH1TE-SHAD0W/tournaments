import type { QueryClient } from '@tanstack/react-query';
import { adminKey, adminRequest } from '../admin/admin-api';
import { saveTournamentSettings, setupKey, type SetupRecord } from './setup-api';

/**
 * One save of the tournament settings the screen has sent (REG-005, RUL-007, RUL-008). Until its answer is read it is the
 * attempt: a lost answer or a gateway answer (520 up) keeps it, and the only action left is to send that same attempt again,
 * with the same request id and the same version, so the server replays its first answer or refuses it. A change is never
 * made twice by accident.
 */
export interface SettingsAttempt {
  requestId: string;
  version: string;
  settings: Record<string, unknown>;
}

/** Sends the attempt and puts the answer in the cache. Nothing is written to the cache on a failure. */
export async function sendSettingsAttempt(queryClient: QueryClient, attempt: SettingsAttempt): Promise<SetupRecord> {
  const saved = await adminRequest(queryClient, () => saveTournamentSettings(attempt.settings, attempt.version, attempt.requestId));
  queryClient.setQueryData(setupKey, saved);
  void queryClient.invalidateQueries({ queryKey: adminKey('tournament') });
  return saved;
}
