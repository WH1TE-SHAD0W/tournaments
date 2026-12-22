import { api } from '@/lib/api';
import { RpcError } from '@/lib/rpc';
import { adminKey } from '../admin/admin-api';

/** The match in play at a table, as `GET /api/admin/tables/board` answers it (real names, the score and the match version). */
export interface BoardMatch {
  matchId: string;
  status: 'in_play';
  playerA: string | null;
  playerB: string | null;
  /** REG-008 item 6: the nicknames beside the real names; null or absent when there is none. */
  nicknameA?: string | null;
  nicknameB?: string | null;
  bestOf: number;
  /** Sets won by A and B. */
  sets: number[];
  /** Points in the set being played. */
  points: number[];
  setIndex: number;
  server: 'A' | 'B';
  timeoutEndsAt: string | null;
  /** SCO-016 item 7, TAB-006 item 1 (#1239): the cards given, by side; absent from an older server's answer. */
  cards?: Record<'A' | 'B', { yellow: boolean; red: boolean }>;
  /** SCO-009 item 6, TAB-006 item 1 (#1239): which player has used their timeout; absent from an older server's answer. */
  timeoutUsed?: Record<'A' | 'B', boolean>;
  /** The match's optimistic-lock version, on the admin board only (#902). */
  version: number;
}

/** One match waiting in a table's queue, in queue order. `called` is true once the players were called. */
export interface BoardQueueItem {
  matchId: string;
  position: number;
  called: boolean;
  playerA: string | null;
  playerB: string | null;
  /** REG-008 item 6: the nicknames beside the real names; null or absent when there is none. */
  nicknameA?: string | null;
  nicknameB?: string | null;
  /** The version a queue change sends back (TAB-004, #902); a stale one is refused with STALE_VERSION. */
  version: number;
}

/**
 * A group a table holds (TAB-007 item 2), in the order the table plays them: its division, matches left, whether it
 * has started (a whole-group move is refused then) and whether another table shares it (shown on both).
 */
export interface BoardGroup {
  id: string;
  name: string;
  divisionId: string;
  divisionName: string;
  matchesLeft: number;
  started: boolean;
  /** The table the group is assigned to: the `fromTableId` of a move. */
  tableId: string | null;
  shared: boolean;
}

/** One table of the board, with the sequence number the data reflects (TAB-006 AC1). */
export interface BoardTable {
  id: string;
  label: string;
  status: 'free' | 'in_play' | 'out_of_service';
  seq: number;
  current: BoardMatch | null;
  queue: BoardQueueItem[];
  /** Its groups in play order (TAB-007 item 2, #931); absent from an older server's answer. */
  groups?: BoardGroup[];
}

/** Cache key under `adminKey()`, so a sign-out drops it with the other admin answers. */
export const boardKey = () => adminKey('control-room', 'board');

/**
 * The board route is in the tables router, which is mounted under `/api/admin/tables` but is not chained into the
 * typed client's type (see setup/tables-api.ts), so the call is typed here. It still goes through the typed client.
 */
interface BoardRoute {
  $get: () => Promise<Response>;
}
const boardRoute = () => (api.api.admin as unknown as { tables: { board: BoardRoute } }).tables.board;

/** Every table with its status, live match and queue (TAB-006 AC1). A refusal or a broken answer is an error. */
export async function fetchBoard(): Promise<BoardTable[]> {
  const res = await boardRoute().$get();
  const body = (await res.json().catch(() => null)) as { tables?: unknown; code?: string } | null;
  if (!res.ok || !body || !Array.isArray(body.tables)) {
    throw new RpcError(
      res.ok ? 500 : res.status,
      (body?.code ?? 'INTERNAL_ERROR') as ConstructorParameters<typeof RpcError>[1],
    );
  }
  return body.tables as BoardTable[];
}
