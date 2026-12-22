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

/** The console's standings read (real names and nicknames, REG-008 item 6) as the RPC types it; its success answer is the only one that carries divisions. */
const readStandings = (queryClient: QueryClient, divisionId: string) =>
  adminRequest(queryClient, async () => (await api.api.admin.play.standings.$get({ query: { divisionId } })).json());

/** The divisions of the standings read, with their groups and their fixtures (DIV-008 AC1). */
export type StandingsReply = Extract<Awaited<ReturnType<typeof readStandings>>, { divisions: unknown }>;

/** The locked groups of a division with their fixtures, from the console's standings read (DIV-008 AC1). */
export async function fetchSchedule(queryClient: QueryClient, divisionId: string): Promise<StandingsReply> {
  const reply = await readStandings(queryClient, divisionId);
  // A refusal is thrown by the client (RpcError) before this point; the type guard keeps the success answer only.
  if ('divisions' in reply) return reply;
  throw new RpcError(500, 'INTERNAL_ERROR');
}

/** The group sizes the draw would use for a division, read before the first draw creates its groups (DIV-005). */
export function fetchGroupSizes(queryClient: QueryClient, divisionId: string) {
  return adminRequest(queryClient, async () => (await api.api.admin.divisions[':id']['group-sizes'].$get({ param: { id: divisionId } })).json());
}

