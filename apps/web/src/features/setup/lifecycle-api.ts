import { api } from '@/lib/api';
import type { SetupRecord } from './setup-api';

/** What the start and complete answers hold: the tournament's state after the change, and what changed (the status). */
export interface LifecycleReply extends SetupRecord {
  changes?: { status: { from: SetupRecord['status']; to: SetupRecord['status'] } };
}

/**
 * Moves the tournament from Draft to Running (ADM-002 item 2). The server sends no version for this change: the request id is
 * the only thing that makes a retry safe. After a lost answer the panel sends the same id again, and the server replays the
 * first answer. A refusal (the status is not Draft any more) comes back as INVALID_STATE with status 400.
 */
export async function startTournament(requestId: string): Promise<LifecycleReply> {
  const res = await api.api.admin.tournament.start.$post({}, { headers: { 'X-Request-ID': requestId } });
  return (await res.json()) as unknown as LifecycleReply;
}

/** Moves the tournament from Running to Completed (ADM-002 item 2). Same rules as `startTournament`; refused unless Running. */
export async function completeTournament(requestId: string): Promise<LifecycleReply> {
  const res = await api.api.admin.tournament.complete.$post({}, { headers: { 'X-Request-ID': requestId } });
  return (await res.json()) as unknown as LifecycleReply;
}
