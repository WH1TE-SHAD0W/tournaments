import { api } from '@/lib/api';
import { RpcError } from '@/lib/rpc';
import { adminKey } from '../admin/admin-api';

/** The fixed kinds a referee can raise (SCO-010 item 3). */
export type FlagKind = 'injury' | 'dispute' | 'table_problem';

/** One open issue flag as `GET /api/admin/flags` answers it (TAB-006 item 2), oldest first. */
export interface OpenFlag {
  id: string;
  kind: FlagKind;
  refereeName: string;
  /** The table the flag was raised on; null when that table was removed since. */
  tableId: string | null;
  tableLabel: string | null;
  matchId: string | null;
  /** Null when the match was removed since. */
  match: {
    stage: string;
    round: number;
    status: string;
    divisionName: string | null;
    playerA: string | null;
    playerB: string | null;
    /** REG-008 item 6: the nicknames beside the real names; null or absent when there is none. */
    nicknameA?: string | null;
    nicknameB?: string | null;
    tableId: string | null;
    tableLabel: string | null;
  } | null;
  createdAt: string;
}

/** Cache key under `adminKey()`, so a sign-out drops it with the other admin answers. */
export const flagsKey = () => adminKey('control-room', 'flags');

interface FlagsRoute {
  $get: () => Promise<Response>;
  ':id': { resolve: { $post: (args: { param: { id: string } }) => Promise<Response> } };
}
/** The flags router is typed here, like the board route (board-api.ts); the calls still go through the typed client. */
const flagsRoute = () => (api.api.admin as unknown as { flags: FlagsRoute }).flags;

/** The open flags, oldest first (TAB-006 item 2). A refusal or a broken answer is an error. */
export async function fetchFlags(): Promise<OpenFlag[]> {
  const res = await flagsRoute().$get();
  const body = (await res.json().catch(() => null)) as { flags?: unknown; code?: string } | null;
  if (!res.ok || !body || !Array.isArray(body.flags)) {
    throw new RpcError(
      res.ok ? 500 : res.status,
      (body?.code ?? 'INTERNAL_ERROR') as ConstructorParameters<typeof RpcError>[1],
    );
  }
  return body.flags as OpenFlag[];
}

/**
 * Marks one flag resolved (TAB-006 item 2). The typed client sends the request id (`X-Request-ID`) and keeps it for a
 * repeat after no answer, so the server resolves it once. A flag that another admin already resolved is an answer too
 * (`changed: false`).
 */
export async function resolveFlag(id: string): Promise<{ id: string; changed: boolean }> {
  const res = await flagsRoute()[':id'].resolve.$post({ param: { id } });
  return (await res.json()) as { id: string; changed: boolean };
}
