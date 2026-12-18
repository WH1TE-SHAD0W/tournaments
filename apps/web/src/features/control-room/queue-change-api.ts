import { api } from '@/lib/api';

/**
 * A queue change (TAB-004 AC1), as `POST /api/admin/tables/queue-changes` takes it. Every named match carries the
 * version the board showed (#902); `toIndex` is 0-based in the target queue without the moved match.
 */
export type QueueChangeRequest =
  | { kind: 'move'; matchId: string; version: number; toTableId: string; toIndex: number }
  | { kind: 'reorder'; matchId: string; version: number; toIndex: number }
  | { kind: 'swap'; matchId: string; version: number; otherMatchId: string; otherVersion: number };

export interface QueueChangeAnswer {
  /** False when the change left every queue as it was. */
  changed: boolean;
  affectedTableIds: string[];
}

interface QueueChangesRoute {
  'queue-changes': { $post: (args: { json: QueueChangeRequest }) => Promise<Response> };
}
/** The tables router is typed here, like the board route (board-api.ts); the call still goes through the typed client. */
const tablesRoute = () => (api.api.admin as unknown as { tables: QueueChangesRoute }).tables;

/**
 * Moves, reorders or swaps queued matches (TAB-004 AC1). The typed client sends the request id (`X-Request-ID`) and
 * keeps it for a repeat after no answer, so the server makes the change once. A refusal is an `RpcError`: a stale
 * version is `STALE_VERSION`, a refused change is `CONFLICT` with its reason in `refusal` (TAB-004 AC2).
 */
export async function sendQueueChange(change: QueueChangeRequest): Promise<QueueChangeAnswer> {
  const res = await tablesRoute()['queue-changes'].$post({ json: change });
  return (await res.json()) as QueueChangeAnswer;
}
