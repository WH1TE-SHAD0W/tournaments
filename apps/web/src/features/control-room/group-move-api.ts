import { api } from '@/lib/api';

/** A whole-group move (TAB-007 item 3), as `POST /api/admin/tables/group-moves` takes it. */
export interface GroupMoveRequest {
  groupId: string;
  /** The table the board showed the group on; a group that moved since is refused with STALE_VERSION. */
  fromTableId: string | null;
  toTableId: string;
}

export interface GroupMoveAnswer {
  changed: boolean;
  groupId: string;
  tableId: string;
  affectedTableIds: string[];
}

interface GroupMovesRoute {
  'group-moves': { $post: (args: { json: GroupMoveRequest }) => Promise<Response> };
}
/** The tables router is typed here, like the board route (board-api.ts); the call still goes through the typed client. */
const tablesRoute = () => (api.api.admin as unknown as { tables: GroupMovesRoute }).tables;

/**
 * Moves a group that has not started to another in-service table (TAB-007 items 3 and 4). The typed client sends the
 * request id, so a repeat after no answer moves it once. A refusal is an `RpcError`: `CONFLICT` with its reason in
 * `refusal` (`group_started`, `table_out_of_service`), `STALE_VERSION` when the group moved since the board was read.
 */
export async function sendGroupMove(move: GroupMoveRequest): Promise<GroupMoveAnswer> {
  const res = await tablesRoute()['group-moves'].$post({ json: move });
  return (await res.json()) as GroupMoveAnswer;
}
