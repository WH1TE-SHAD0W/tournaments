import { api } from '@/lib/api';
import { RpcError } from '@/lib/rpc';
import { adminKey } from '../admin/admin-api';

/** Player status and source as the server stores them (`players.status`, `players.source`). */
export type PlayerStatus = 'active' | 'withdrawn' | 'waitlist' | 'pending';
export type PlayerSource = 'qr' | 'admin';
export type PlayerSex = 'M' | 'F' | 'other';

/**
 * One row of the admin players list: only the fields ADM-003 AC1 shows. The server answer also carries
 * contact fields and token hashes; they are not read here, so they never reach the screen's state.
 * `age` and `sex` are `null` when the player did not give them (since #725).
 */
export interface AdminPlayer {
  id: string;
  name: string;
  age: number | null;
  sex: PlayerSex | null;
  status: PlayerStatus;
  source: PlayerSource;
  divisionId: string | null;
}

export interface AdminDivisionOption {
  id: string;
  name: string;
}

/**
 * What the list is filtered by. The name search (`q`, ADM-003 AC2, I18N-006) is answered by the server;
 * the division filter is `divisionId`. Empty values are left out of the request.
 * Later row actions (#270, #271, #290, #347, #371, #373) add their own calls next to `fetchPlayers`
 * and reuse `playersKey` so a change refreshes the list.
 */
export interface PlayersFilter {
  q?: string;
  divisionId?: string;
}

/** Cache key of one list answer; under `adminKey()`, so a sign-out drops it with the others. */
export const playersKey = (filter: PlayersFilter) => [...adminKey('players', 'list'), filter] as const;

/** Cache key of the division options used by the filter. */
export const divisionOptionsKey = () => adminKey('players', 'divisions');

export async function fetchPlayers(filter: PlayersFilter): Promise<AdminPlayer[]> {
  const query: Record<string, string> = {};
  if (filter.q) query.q = filter.q;
  if (filter.divisionId) query.divisionId = filter.divisionId;
  const res = await api.api.admin.players.$get({ query });
  const body = await res.json();
  if (!('players' in body)) throw new RpcError(res.status, body.code, body.field);
  return body.players.map((player) => ({
    id: player.id,
    name: player.name,
    age: player.age,
    sex: player.sex as PlayerSex | null,
    status: player.status as PlayerStatus,
    source: player.source as PlayerSource,
    divisionId: player.divisionId,
  }));
}

/**
 * The division options for the filter come from the public tournament answer, which lists every division with
 * its id and name (the admin divisions route is not in the typed client yet). Names are public anyway.
 */
export async function fetchDivisionOptions(): Promise<AdminDivisionOption[]> {
  const res = await api.api.public.tournament.$get();
  const body = await res.json();
  if (!('divisions' in body)) return [];
  return body.divisions.map((division) => ({ id: division.id, name: division.name }));
}
