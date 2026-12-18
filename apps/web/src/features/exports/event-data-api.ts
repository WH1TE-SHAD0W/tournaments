import type { QueryClient } from '@tanstack/react-query';
import type { ErrorCode } from '@tournaments/server/lib/errors';
import { api } from '@/lib/api';
import { RpcError } from '@/lib/rpc';
import { adminKey, adminRequest } from '../admin/admin-api';

/**
 * Whether removing every player's age, sex, phone and email is offered (PRV-003 item 1,
 * `GET /api/admin/players/event-data`), and how many players still hold any of them. `reason` is a code.
 */
export interface EventDataStatus {
  available: boolean;
  reason: 'tournament_not_completed' | 'divisions_not_completed' | null;
  playersWithData: number;
}

/** The removal's answer: counts only, no names or personal data. */
export interface EventDataRemoval {
  players: number;
  auditEntries: number;
  storedReplies: number;
}

/** Under `adminKey()`, so a sign-out drops it with the other admin answers. */
export const eventDataKey = () => adminKey('exports', 'event-data');

async function readOrThrow(res: Response): Promise<unknown> {
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const failure = (body ?? {}) as { code?: ErrorCode; field?: string };
    throw new RpcError(res.status, failure.code ?? 'INTERNAL_ERROR', failure.field);
  }
  return body;
}

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

export function fetchEventDataStatus(queryClient: QueryClient): Promise<EventDataStatus> {
  return adminRequest(queryClient, async () => {
    const body = (await readOrThrow(await api.api.admin.players['event-data'].$get())) as Partial<EventDataStatus> | null;
    const reason = body?.reason;
    if (
      typeof body?.available !== 'boolean' ||
      !isCount(body.playersWithData) ||
      !(reason === null || reason === 'tournament_not_completed' || reason === 'divisions_not_completed')
    ) {
      // A broken answer is an error, never "nothing to remove".
      throw new RpcError(500, 'INTERNAL_ERROR');
    }
    return { available: body.available, reason, playersWithData: body.playersWithData };
  });
}

/**
 * PRV-003 items 1 and 2: the removal, with `{ confirm: true }`; the RPC client adds the request id and keeps it when
 * the same request is sent again after a lost answer, so the server carries it out once.
 */
export async function removeEventData(): Promise<EventDataRemoval> {
  const res = await api.api.admin.players['event-data'].remove.$post({ json: { confirm: true } });
  const body = (await readOrThrow(res)) as Partial<EventDataRemoval> | null;
  if (!isCount(body?.players) || !isCount(body.auditEntries) || !isCount(body.storedReplies)) throw new RpcError(500, 'INTERNAL_ERROR');
  return { players: body.players, auditEntries: body.auditEntries, storedReplies: body.storedReplies };
}
