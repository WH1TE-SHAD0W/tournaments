import type { QueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { adminRequest } from '../admin/admin-api';
import type { StandingsReply } from './schedule-model';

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

/** The locked groups of a division with their fixtures, from the public standings read (DIV-008 AC1; public fields only). */
export function fetchSchedule(queryClient: QueryClient, divisionId: string): Promise<StandingsReply> {
  return adminRequest(queryClient, async () => (await api.api.public.standings.$get({ query: { divisionId } })).json() as unknown as Promise<StandingsReply>);
}
