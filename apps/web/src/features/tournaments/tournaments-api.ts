import { api } from '@/lib/api';
import { adminKey } from '../admin/admin-api';

/** A tournament's state (ADM-012 item 7: Archived is a state of its own). */
export type TournamentState = 'Draft' | 'Running' | 'Completed' | 'Archived';

/** A row of the console's list (ADM-011 item 1); `ownerEmail` only in a platform admin's list (ADM-010 item 1). */
export interface ConsoleTournament {
  id: string;
  name: string;
  date: string;
  venue: string;
  status: TournamentState;
  ownerEmail?: string | null;
}

/** Cache keys under `'admin'`, so a sign-out drops them. */
export const TOURNAMENTS_KEY = adminKey('tournaments');

/** The tournaments this account may manage, newest first (the server sorts, ADM-011 item 6). */
export async function fetchConsoleTournaments(): Promise<ConsoleTournament[]> {
  const res = await api.api.admin.tournaments.$get();
  const body = await res.json();
  return body.tournaments as ConsoleTournament[];
}

export interface NewTournament {
  name: string;
  date: string;
  venue: string;
}

/** Creates a tournament in Draft owned by this account (ADM-011 item 2); a pending account gets `403 ACCOUNT_PENDING`. */
export async function createTournament(input: NewTournament): Promise<ConsoleTournament> {
  const res = await api.api.admin.tournaments.$post({ json: input });
  return (await res.json()) as ConsoleTournament;
}

/** The three actions of ADM-012, each behind its confirmation screen. */
export type TournamentAction = 'archive' | 'unarchive' | 'delete';

/** Runs one action; a wrong state answers `409 INVALID_STATE` (field `status`, or `players` for a delete with players). */
export async function runTournamentAction(id: string, action: TournamentAction): Promise<void> {
  const route = api.api.admin.tournaments[':tournamentId'];
  const param = { param: { tournamentId: id } };
  if (action === 'archive') await route.archive.$post(param);
  else if (action === 'unarchive') await route.unarchive.$post(param);
  else await route.$delete(param);
}

/** Which actions the list offers for a tournament in `status` (ADM-012 items 1, 2 and 6). */
export function actionsFor(status: TournamentState, platformAdmin: boolean): TournamentAction[] {
  if (status === 'Completed') return ['archive'];
  if (status === 'Archived') return platformAdmin ? ['unarchive'] : [];
  if (status === 'Draft') return ['delete'];
  return [];
}
