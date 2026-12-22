import { api } from '@/lib/api';
import { RpcError, RpcNetworkError } from '@/lib/rpc';
import type { ErrorCode } from '@tournaments/server/lib/errors';
import { adminKey } from '../admin/admin-api';
import type { PlayerSex, PlayerSource, PlayerStatus } from './players-api';

/**
 * One record of a possible-duplicate pair, as the server gives it (REG-004 AC2). The answer carries no contact data
 * and no group or match facts: the screen shows only these fields. Age, sex and times are for the admin only.
 */
export interface DuplicatePlayer {
  id: string;
  name: string;
  /** REG-008 item 6: null or absent when the player has none. */
  nickname?: string | null;
  age: number | null;
  sex: PlayerSex | null;
  status: PlayerStatus;
  source: PlayerSource;
  divisionId: string | null;
  createdAt: string | null;
}

/** Two records with the same name (ignoring case and diacritics) and age; `key` names the pair on the screen. */
export interface DuplicatePair {
  key: string;
  a: DuplicatePlayer;
  b: DuplicatePlayer;
}

/** What the server saved by a merge: the kept record, and what moved. No removed id comes back. */
export interface MergedAnswer {
  keptId: string;
  movedMatches: number;
  movedMembership: boolean;
}

/** Cache key of the pairs; under `adminKey()`, so a sign-out drops it with the other admin answers. */
export const duplicatesKey = () => [...adminKey('players', 'duplicates')] as const;

/** The pair's key: both ids in order (the server sends the older record first). */
export const pairKeyOf = (a: { id: string }, b: { id: string }) => `${a.id}:${b.id}`;

interface PlayerAnswer {
  id: string;
  name: string;
  /** REG-008 item 6: null or absent when the player has none. */
  nickname?: string | null;
  age: number | null;
  sex: string | null;
  status: string;
  source: string;
  divisionId: string | null;
  createdAt?: unknown;
}

function toDuplicatePlayer(player: PlayerAnswer): DuplicatePlayer {
  return {
    id: player.id,
    name: player.name,
    nickname: player.nickname ?? null,
    age: player.age,
    sex: player.sex as PlayerSex | null,
    status: player.status as PlayerStatus,
    source: player.source as PlayerSource,
    divisionId: player.divisionId,
    createdAt: typeof player.createdAt === 'string' ? player.createdAt : null,
  };
}

/** The possible duplicates now (REG-004 AC2). Read again after every merge: the server's data, never a copy kept here. */
export async function fetchDuplicatePairs(): Promise<DuplicatePair[]> {
  const res = await api.api.admin.players.duplicates.$get();
  const body: unknown = await res.json();
  if (!(typeof body === 'object' && body !== null && 'pairs' in body && Array.isArray(body.pairs))) {
    const failure = (body ?? {}) as { code?: ErrorCode; field?: string };
    throw new RpcError(res.status, failure.code ?? 'INTERNAL_ERROR', failure.field);
  }
  return (body.pairs as { a: PlayerAnswer; b: PlayerAnswer }[]).map((pair) => {
    const a = toDuplicatePlayer(pair.a);
    const b = toDuplicatePlayer(pair.b);
    return { key: pairKeyOf(a, b), a, b };
  });
}

/**
 * Merges the other record of a pair into the kept one (REG-004 AC2), through the shared typed client: its request id
 * is kept while no answer is stored (lib/rpc). Resolves with what was saved. A refusal, a 404 or a 401 rejects with
 * RpcError, which carries the reason and the match ids of a refusal. A 2xx without the kept id does not say what was
 * saved: it rejects with RpcNetworkError, which the screen reads as "not sure".
 */
export async function mergeDuplicates(keepId: string, removeId: string): Promise<MergedAnswer> {
  const res = await api.api.admin.players.merge.$post({ json: { keepId, removeId } });
  const body: unknown = await res.json();
  if (typeof body === 'object' && body !== null && 'keptId' in body && typeof body.keptId === 'string') {
    const saved = body as { keptId: string; movedMatches?: unknown; movedMembership?: unknown };
    return {
      keptId: saved.keptId,
      movedMatches: typeof saved.movedMatches === 'number' ? saved.movedMatches : 0,
      movedMembership: saved.movedMembership === true,
    };
  }
  throw new RpcNetworkError(false);
}
