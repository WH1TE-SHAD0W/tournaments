import { api } from '@/lib/api';
import { adminKey } from '../admin/admin-api';
import type { SetupDetails } from './setup-model';

/** Cache key of the details: it starts with `admin`, so a sign-out drops it with the rest (see admin-api.ts). */
export const setupKey = adminKey('setup');

/** What the admin read answers: the saved details, the lifecycle status and the version to send back with a change. */
export interface SetupRecord extends SetupDetails {
  status: 'Draft' | 'Running' | 'Completed';
  version: string;
}

/** Reads the tournament details behind the admin session (ADM-002 AC1). */
export async function fetchSetup(): Promise<SetupRecord> {
  const res = await api.api.admin.tournament.$get();
  return (await res.json()) as unknown as SetupRecord;
}

/**
 * Saves the changed fields (ADM-002 AC1). `expectedVersion` is the version the change was made against: if another
 * admin has changed the details since, the server refuses it (STALE_VERSION) and nothing is overwritten.
 */
export async function saveSetup(changes: Partial<SetupDetails>, expectedVersion: string): Promise<SetupRecord> {
  const res = await api.api.admin.tournament.$patch({ json: { ...changes, expectedVersion } });
  return (await res.json()) as unknown as SetupRecord;
}
