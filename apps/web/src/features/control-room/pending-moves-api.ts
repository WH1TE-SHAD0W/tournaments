import { api } from '@/lib/api';
import { RpcError } from '@/lib/rpc';
import { adminKey } from '../admin/admin-api';
import type { NamedPlayer } from '@/lib/player-name';
import type { MatchNames } from './match-names';

/** A refill waiting for the admin (TAB-003 item 4): the match the deal would put at `queuePosition` of `tableId`. */
export interface PendingRefill {
  matchId: string;
  tableId: string;
  queuePosition: number;
}

/** A blocked-head swap waiting for the admin: `readyMatchId` (now at `fromTableId`) would go first at `tableId`. */
export interface PendingSwap {
  blockedMatchId: string;
  readyMatchId: string;
  tableId: string;
  fromTableId: string;
}

/** `GET /api/admin/tables/pending-moves`: the mode, the waiting list (ids only) and the version that confirms it. */
export interface PendingMoves {
  tapToConfirm: boolean;
  version: string;
  refills: PendingRefill[];
  swaps: PendingSwap[];
}

/** What `POST /api/admin/tables/pending-moves/confirm` answers once the list was applied. */
export interface ConfirmPendingAnswer {
  refills: PendingRefill[];
  swaps: PendingSwap[];
  affectedTableIds: string[];
}

/** Cache key under `adminKey()`, so a sign-out drops it with the other admin answers. */
export const pendingMovesKey = () => adminKey('control-room', 'pending-moves');
/** The public names of the matches a refill names, which are on no table yet and so not on the board. */
export const pendingNamesKey = (ids: readonly string[]) => adminKey('control-room', 'pending-names', ...ids);

interface PendingRoute {
  'pending-moves': {
    $get: () => Promise<Response>;
    confirm: { $post: (args: { json: { version: string } }) => Promise<Response> };
  };
}
/** The tables router is typed here, like the board route (board-api.ts); the calls still go through the typed client. */
const tablesRoute = () => (api.api.admin as unknown as { tables: PendingRoute }).tables;

/** The waiting refills and swaps (TAB-003 item 4). A refusal or a broken answer is an error. */
export async function fetchPendingMoves(): Promise<PendingMoves> {
  const res = await tablesRoute()['pending-moves'].$get();
  const body = (await res.json().catch(() => null)) as (Partial<PendingMoves> & { code?: string }) | null;
  if (!res.ok || !body || typeof body.version !== 'string' || !Array.isArray(body.refills) || !Array.isArray(body.swaps)) {
    throw new RpcError(
      res.ok ? 500 : res.status,
      (body?.code ?? 'INTERNAL_ERROR') as ConstructorParameters<typeof RpcError>[1],
    );
  }
  return { tapToConfirm: body.tapToConfirm === true, version: body.version, refills: body.refills, swaps: body.swaps };
}

/**
 * Confirms the whole waiting list the admin saw (TAB-003 item 4), sending back its `version`. The typed client sends
 * the request id (`X-Request-ID`) and keeps it for a repeat after no answer, so the server applies the list once. A
 * list that changed since is an `RpcError` with `STALE_VERSION`.
 */
export async function confirmPendingMoves(version: string): Promise<ConfirmPendingAnswer> {
  const res = await tablesRoute()['pending-moves'].confirm.$post({ json: { version } });
  return (await res.json()) as ConfirmPendingAnswer;
}

/** The console's matches list reads at most this many matches a page (DSH-003). */
const NAMES_PAGE_SIZE = 100;
/** A tournament of 100 players has well under this many waiting matches; past it the names are left out. */
const NAMES_MAX_PAGES = 5;

/**
 * The real names and nicknames of the given matches, from the upcoming page of the console's matches list (REG-008 item 6).
 * The pending list carries ids only, and a refilled match is on no table yet, so the board does not know it. A match
 * not found keeps no name; the list then shows it without names.
 */
export async function fetchMatchNames(ids: readonly string[]): Promise<Record<string, MatchNames>> {
  const wanted = new Set(ids);
  const names: Record<string, MatchNames> = {};
  for (let page = 0; page < NAMES_MAX_PAGES && wanted.size > 0; page += 1) {
    const query = { filter: 'upcoming', limit: String(NAMES_PAGE_SIZE), offset: String(page * NAMES_PAGE_SIZE) };
    const res = await api.api.admin.play.matches.$get({ query: query as never });
    if (!res.ok) break;
    const body = (await res.json().catch(() => null)) as {
      matches?: { id: string; playerA: NamedPlayer | null; playerB: NamedPlayer | null }[];
      total?: number;
    } | null;
    if (!body || !Array.isArray(body.matches)) break;
    for (const match of body.matches) {
      if (!wanted.has(match.id)) continue;
      names[match.id] = {
        playerA: match.playerA?.name ?? null,
        playerB: match.playerB?.name ?? null,
        nicknameA: match.playerA?.nickname,
        nicknameB: match.playerB?.nickname,
      };
      wanted.delete(match.id);
    }
    if ((page + 1) * NAMES_PAGE_SIZE >= (body.total ?? 0)) break;
  }
  return names;
}
