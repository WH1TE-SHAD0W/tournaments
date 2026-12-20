import { api } from '@/lib/api';
import { adminKey } from '../admin/admin-api';

/** A player as the start preview's seed picker shows it (admin-only: name, age and sex). */
export interface StartPlayer {
  id: string;
  name: string;
  age: number | null;
  sex: string | null;
  status: string;
  divisionId: string | null;
  /** ADM-018: the admin's club-player mark, which the start confirmation's share warning counts (ADM-019 item 3). */
  clubPlayer: boolean;
}

/** Cache key under the admin players list, so a sign-out and a players refresh drop it too. */
export const startPlayersKey = adminKey('players', 'start-preview');

/** The admin players list, reduced to what the seed picker needs; contact details are not kept. */
export async function fetchStartPlayers(): Promise<StartPlayer[]> {
  const res = await api.api.admin.players.$get({ query: {} });
  const body = (await res.json()) as unknown as {
    players: Array<{ id: string; name: string; age?: number | null; sex?: string | null; status: string; divisionId: string | null; clubPlayer?: boolean }>;
  };
  return body.players.map((player) => ({
    id: player.id,
    name: player.name,
    age: player.age ?? null,
    sex: player.sex ?? null,
    status: player.status,
    divisionId: player.divisionId,
    clubPlayer: player.clubPlayer === true,
  }));
}
