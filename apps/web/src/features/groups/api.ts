import type { QueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { RpcError } from '@/lib/rpc';
import { adminRequest } from '../admin/admin-api';

/** The divisions the board can show: the admin divisions list, shared with the divisions screen. */
export function fetchDivisions(queryClient: QueryClient) {
  return adminRequest(queryClient, async () => (await api.api.admin.divisions.$get()).json());
}

/** The groups of one division with their members (DIV-007 groups read). */
export function fetchGroups(queryClient: QueryClient, divisionId: string) {
  return adminRequest(queryClient, async () => (await api.api.admin.divisions[':id'].groups.$get({ param: { id: divisionId } })).json());
}

/** Swap two players between their groups (DIV-007 AC1). The server writes the audit entry. */
export function swapPlayers(queryClient: QueryClient, input: { player1Id: string; player2Id: string }) {
  return adminRequest(queryClient, async () => (await api.api.admin.divisions.swap.$post({ json: input })).json());
}

/** Move one player to another group of the same division (DIV-007 AC1). The server writes the audit entry. */
export function movePlayer(queryClient: QueryClient, input: { playerId: string; targetGroupId: string }) {
  return adminRequest(queryClient, async () => (await api.api.admin.divisions.move.$post({ json: input })).json());
}

/** The public standings read as the RPC types it; its success answer is the only one that carries divisions. */
const readStandings = (queryClient: QueryClient, divisionId: string) =>
  adminRequest(queryClient, async () => (await api.api.public.standings.$get({ query: { divisionId } })).json());

/** The divisions of the standings read, with their groups and their fixtures (DIV-008 AC1; public fields only). */
export type StandingsReply = Extract<Awaited<ReturnType<typeof readStandings>>, { divisions: unknown }>;

/** The locked groups of a division with their fixtures, from the public standings read (DIV-008 AC1; public fields only). */
export async function fetchSchedule(queryClient: QueryClient, divisionId: string): Promise<StandingsReply> {
  const reply = await readStandings(queryClient, divisionId);
  // A refusal is thrown by the client (RpcError) before this point; the type guard keeps the success answer only.
  if ('divisions' in reply) return reply;
  throw new RpcError(500, 'INTERNAL_ERROR');
}

/**
 * Run or re-run the random draw of a division (DIV-006 AC1, RUL-006 AC1). No seed is sent: the draw is random, and the
 * server answers with the new groups and the uneven-groups warning code when it has one. A refusal is thrown as RpcError.
 */
export function runDraw(queryClient: QueryClient, divisionId: string) {
  return adminRequest(queryClient, async () => (await api.api.admin.divisions[':id'].draw.$post({ param: { id: divisionId } }, { init: { body: JSON.stringify({}), headers: { 'content-type': 'application/json' } } })).json());
}

/** The group sizes the draw would use for a division, read before the first draw creates its groups (DIV-005). */
export function fetchGroupSizes(queryClient: QueryClient, divisionId: string) {
  return adminRequest(queryClient, async () => (await api.api.admin.divisions[':id']['group-sizes'].$get({ param: { id: divisionId } })).json());
}

/**
 * Place a player in a group on purpose before the shuffle (DIV-006 AC2, RUL-006 AC4): by group id, or before the first
 * draw by group number (the server creates the groups then). The player stays there on every later draw.
 */
export function placePlayer(queryClient: QueryClient, divisionId: string, input: { playerId: string; groupId?: string; groupNumber?: number }) {
  return adminRequest(queryClient, async () => (await api.api.admin.divisions[':id']['place-player'].$post({ param: { id: divisionId } }, { init: { body: JSON.stringify(input), headers: { 'content-type': 'application/json' } } })).json());
}

/** Pin or unpin one player (DIV-006 AC2): a pinned player stays in place on every re-shuffle. */
export function pinPlayer(queryClient: QueryClient, divisionId: string, input: { playerId: string; pinned: boolean }) {
  return adminRequest(queryClient, async () => (await api.api.admin.divisions[':id']['pin-player'].$post({ param: { id: divisionId } }, { init: { body: JSON.stringify(input), headers: { 'content-type': 'application/json' } } })).json());
}

/** Pin or unpin a whole group (DIV-006 AC2): the draw keeps its members and fills it to its normal size. */
export function pinGroup(queryClient: QueryClient, divisionId: string, input: { groupId: string; pinned: boolean }) {
  return adminRequest(queryClient, async () => (await api.api.admin.divisions[':id']['pin-group'].$post({ param: { id: divisionId } }, { init: { body: JSON.stringify(input), headers: { 'content-type': 'application/json' } } })).json());
}
