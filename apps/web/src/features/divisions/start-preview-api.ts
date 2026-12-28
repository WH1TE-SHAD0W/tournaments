import { poolOfState, type PlayerPool } from '@tournaments/rules';
import { api } from '@/lib/api';
import { adminKey } from '../admin/admin-api';

/** A player as the start preview's seed picker shows it (admin-only: name, age and sex). */
export interface StartPlayer {
  id: string;
  name: string;
  /** REG-008 item 6: null or absent when the player has none. */
  nickname?: string | null;
  age: number | null;
  sex: string | null;
  status: string;
  divisionId: string | null;
  /** DIV-012 item 1: the player's phase; with `divisionManual`, what the start set reads (DIV-001 item 7). */
  phase: number;
  divisionManual: boolean;
  /** ADM-018: the admin's club-player mark, which the start confirmation's share warning counts (ADM-019 item 3). */
  clubPlayer: boolean;
  /** DIV-015: the player's pool, from their state; a start takes only its category's own (item 3). */
  pool: PlayerPool;
  /** Placed in a group: counts where stored, as the server's start set reads it (DIV-001 item 7). */
  inGroup: boolean;
  /** ADM-021: marked present; the start takes only present players (DIV-004 item 6). */
  arrived: boolean;
}

/** DIV-004 item 6: a player the start leaves out because they are not present, as `group-sizes` names them. */
export type LeftOutPlayer = Pick<StartPlayer, 'id' | 'name' | 'nickname'>;

/** Cache key under the admin players list, so a sign-out and a players refresh drop it too. */
export const startPlayersKey = adminKey('players', 'start-preview');

/** The admin players list, reduced to what the seed picker needs; contact details are not kept. */
export async function fetchStartPlayers(): Promise<StartPlayer[]> {
  const res = await api.api.admin.players.$get({ query: {} });
  const body = (await res.json()) as unknown as {
    players: Array<{ id: string; name: string; nickname?: string | null; age?: number | null; sex?: string | null; status: string; divisionId: string | null; phase?: number; divisionManual?: boolean; clubPlayer?: boolean; memberState?: 'off' | 'club' | 'sstz'; inGroup?: boolean; arrivedAt?: string | null }>;
  };
  return body.players.map((player) => ({
    id: player.id,
    name: player.name,
    nickname: player.nickname ?? null,
    age: player.age ?? null,
    sex: player.sex ?? null,
    status: player.status,
    divisionId: player.divisionId,
    phase: player.phase ?? 1,
    divisionManual: player.divisionManual ?? false,
    clubPlayer: player.clubPlayer === true,
    pool: poolOfState(player.memberState ?? 'off'),
    inGroup: player.inGroup === true,
    arrived: typeof player.arrivedAt === 'string',
  }));
}
