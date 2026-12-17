import { hc } from 'hono/client';
import type { AppType } from '@tournaments/server/rpc';
import { api } from '@/lib/api';
import { RpcError, RpcNetworkError, randomRequestId } from '@/lib/rpc';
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

/** The server's answer to a merge: the kept record, and what moved. No removed id comes back. */
export type MergeAnswer =
  | { kind: 'merged'; keptId: string; movedMatches: number; movedMembership: boolean }
  | { kind: 'answer'; status: number; code: string; reason?: string; matchCount: number };

/** Cache key of the pairs; under `adminKey()`, so a sign-out drops it with the other admin answers. */
export const duplicatesKey = () => [...adminKey('players', 'duplicates')] as const;

/** The pair's key: both ids in order (the server sends the older record first). */
export const pairKeyOf = (a: { id: string }, b: { id: string }) => `${a.id}:${b.id}`;

interface PlayerAnswer {
  id: string;
  name: string;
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
 * The merge goes through its own typed client, not the shared one: the shared client throws on every
 * refusal and keeps only the code, so the reason and the matches in the way of a 409 would be lost (REG-004 AC2).
 * The request id follows the same rule as the shared client (PLT-001 AC2): a request repeated after no answer
 * keeps its id, so the server saves it once; any answer, a refusal included, ends the id, and so does a changed
 * choice, whose body differs.
 */
const PENDING_LIMIT = 20;
const NO_ANSWER_STATUSES = new Set([429, 502, 503, 504]);
const ANSWER_TIMEOUT_MS = 20_000;
/** Body text (which holds the two ids) -> the request id of the attempt that got no answer. */
const unanswered = new Map<string, string>();

async function mergeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const body = typeof init?.body === 'string' ? init.body : '';
  const requestId = unanswered.get(body) ?? randomRequestId();
  unanswered.delete(body);
  if (body) unanswered.set(body, requestId);
  while (unanswered.size > PENDING_LIMIT) unanswered.delete(unanswered.keys().next().value as string);
  const headers = new Headers(init?.headers);
  headers.set('X-Request-ID', requestId);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ANSWER_TIMEOUT_MS);
  let text: string;
  let status: number;
  let statusText: string;
  let responseHeaders: Headers;
  try {
    const received = await fetch(input, { ...init, headers, signal: controller.signal });
    status = received.status;
    statusText = received.statusText;
    responseHeaders = received.headers;
    // The body is read in full here: an answer cut off on the way is no answer, and keeps its id.
    text = await received.text();
  } catch {
    throw new RpcNetworkError(controller.signal.aborted);
  } finally {
    clearTimeout(timer);
  }
  // A request still running with this id (REQUEST_IN_PROGRESS) and a gateway or rate-limit answer say nothing
  // about the save, so the id stays; the server stores every other answer under its id, so that id is over.
  let code: string | undefined;
  try {
    code = (JSON.parse(text) as { code?: string }).code;
  } catch {
    code = undefined;
  }
  if (!NO_ANSWER_STATUSES.has(status) && code !== 'REQUEST_IN_PROGRESS') unanswered.delete(body);
  return new Response(text, { status, statusText, headers: responseHeaders });
}

const mergeRoute = hc<AppType>('', { fetch: mergeFetch }).api.admin.players.merge;

/**
 * Merges the other record of a pair into the kept one (REG-004 AC2). Resolves with the server's answer, whatever it
 * is; rejects with RpcNetworkError when no answer arrived (connection lost, timeout), which the screen reports as unknown.
 */
export async function mergeDuplicates(keepId: string, removeId: string): Promise<MergeAnswer> {
  const res = await mergeRoute.$post({ json: { keepId, removeId } });
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return { kind: 'answer', status: res.status, code: 'INTERNAL_ERROR', matchCount: 0 };
  }
  if (res.ok && typeof body === 'object' && body !== null && 'keptId' in body) {
    const merged = body as { keptId: string; movedMatches: number; movedMembership: boolean };
    return { kind: 'merged', keptId: merged.keptId, movedMatches: merged.movedMatches, movedMembership: merged.movedMembership };
  }
  const failure = (typeof body === 'object' && body !== null ? body : {}) as { code?: string; reason?: string; matchIds?: unknown };
  return {
    kind: 'answer',
    status: res.status,
    code: failure.code ?? 'INTERNAL_ERROR',
    ...(typeof failure.reason === 'string' ? { reason: failure.reason } : {}),
    matchCount: Array.isArray(failure.matchIds) ? failure.matchIds.length : 0,
  };
}
