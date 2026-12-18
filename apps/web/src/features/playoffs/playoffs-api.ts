import type { QueryClient } from '@tanstack/react-query';
import type { Bracket, BracketMode, PlayerComparison } from '@tournaments/rules';
import { api } from '@/lib/api';
import { RpcError } from '@/lib/rpc';
import type { ErrorCode } from '@tournaments/server/lib/errors';
import { adminKey, adminRequest } from '../admin/admin-api';

export type { Bracket, BracketMode, PlayerComparison };
export type TieDecider = 'play_in' | 'mini_round_robin' | 'draw';

/*
 * The answers as the server's playoffs module sends them (`compute.ts` QualifiersView, `service.ts`
 * BracketPreviewView). The server package exports only its RPC type, so the shapes the screen reads are written here.
 */
export interface PlayerRef {
  playerId: string;
  name: string;
  groupId: string;
  groupName: string;
  withdrawn: boolean;
}

export interface QualifierView extends PlayerRef {
  seed: number;
  seedTo: number;
  seedFinal: boolean;
  position: number;
}

export type QualifiersStatus = 'no_groups' | 'provisional' | 'ties_to_settle' | 'seed_draw_pending' | 'settled' | 'confirmed';

export interface LastSpotDecider {
  kind: TieDecider;
  status: 'waiting' | 'settled' | 'still_tied';
  matchIds: string[];
  seed: number | null;
  chosen: string[] | null;
}

export interface LastSpotTie {
  position: number;
  spots: number;
  players: PlayerRef[];
  criterion: {
    status: 'settled' | 'order_open' | 'still_tied';
    stillTied: { players: PlayerRef[]; spots: number } | null;
    otherLevelRanks: boolean;
  } | null;
  decider: LastSpotDecider | null;
}

export interface QualifiersView {
  divisionId: string;
  rule: { mode: 'per_group' | 'total'; count: number };
  status: QualifiersStatus;
  complete: boolean;
  unfinishedMatches: number;
  qualifiersFinal: boolean;
  seedsFinal: boolean;
  qualifiers: QualifierView[];
  cutLine: {
    total: number;
    groups: Array<{ groupId: string; groupName: string; size: number; qualifying: number; undecided: number }>;
  };
  seedTies: Array<{ position: number; seedFrom: number; seedTo: number; ranks: Array<{ players: PlayerRef[]; drawn: boolean }> }>;
  groupTies: Array<{
    groupId: string;
    groupName: string;
    players: PlayerRef[];
    positionFrom: number;
    positionTo: number;
    qualified: number;
    heldBack: boolean;
  }>;
  lastSpotTie: LastSpotTie | null;
}

export type BracketBlocker = 'not_settled' | 'confirmed' | 'too_few_qualifiers' | 'invalid_qualifiers';

export interface BracketPreviewView {
  divisionId: string;
  status: QualifiersStatus;
  canConfirm: boolean;
  blocker: BracketBlocker | null;
  defaultMode: BracketMode;
  version: string | null;
  qualifiers: Array<{ seed: number; playerId: string; name: string; groupId: string; groupName: string }>;
  countsSameInBothModes: boolean | null;
  players: PlayerComparison[];
  brackets: Record<BracketMode, Bracket> | null;
}

/** Cache keys under `adminKey()`, so a sign-out drops them with the other admin answers. */
export const qualifiersKey = (divisionId: string) => adminKey('playoffs', divisionId, 'qualifiers');
export const previewKey = (divisionId: string) => adminKey('playoffs', divisionId, 'bracket-preview');

/**
 * The playoffs router is mounted under `/api/admin/playoffs` but its routes are added one by one, so they are not in
 * the typed client's type (as for the tables board, control-room/board-api.ts). The calls still go through the typed
 * client, so they get the request id (PLT-001) and the error handling of `rpc.ts`.
 */
interface Endpoint {
  $get: (args: { param: { divisionId: string } }) => Promise<Response>;
  $post: (args: { param: { divisionId: string } }, options?: { init?: RequestInit }) => Promise<Response>;
  $put: (args: { param: { divisionId: string } }, options?: { init?: RequestInit }) => Promise<Response>;
}
type PlayoffsRoutes = Record<
  ':divisionId',
  Record<'qualifiers' | 'bracket-preview' | 'bracket' | 'tie-decider' | 'seed-draw' | 'qualifiers-rule', Endpoint>
>;
const routes = () => (api.api.admin as unknown as { playoffs: PlayoffsRoutes }).playoffs[':divisionId'];

const jsonInit = (body: unknown): { init: RequestInit } => ({
  init: { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } },
});

/** Reads an answer; a refusal is thrown by the client before this, a broken answer is an error too (never "empty"). */
async function read<T>(res: Response, isValid: (body: unknown) => boolean): Promise<T> {
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok || !isValid(body)) {
    const code = (body as { code?: string } | null)?.code ?? 'INTERNAL_ERROR';
    throw new RpcError(res.ok ? 500 : res.status, code as ErrorCode);
  }
  return body as T;
}

const hasKey = (key: string) => (body: unknown) => !!body && typeof body === 'object' && key in body;

/** BRK-002 item 1: the qualifiers in seed order, the cut line and the open ties (`GET .../qualifiers`). */
export function fetchQualifiers(queryClient: QueryClient, divisionId: string): Promise<QualifiersView> {
  return adminRequest(queryClient, async () => read<QualifiersView>(await routes().qualifiers.$get({ param: { divisionId } }), hasKey('qualifiers')));
}

/** BRK-004 item 1: the bracket in both modes with the match counts per player (`GET .../bracket-preview`). */
export function fetchBracketPreview(queryClient: QueryClient, divisionId: string): Promise<BracketPreviewView> {
  return adminRequest(queryClient, async () =>
    read<BracketPreviewView>(await routes()['bracket-preview'].$get({ param: { divisionId } }), hasKey('canConfirm')),
  );
}

/** BRK-004 item 3: confirm the bracket in the chosen mode, with the preview's version (the optimistic lock). */
export function confirmBracket(queryClient: QueryClient, divisionId: string, input: { mode: BracketMode; version: string }) {
  return adminRequest(queryClient, async () =>
    read<{ matchIds: string[] }>(await routes().bracket.$post({ param: { divisionId } }, jsonInit(input)), hasKey('matchIds')),
  );
}

/** BRK-003 item 1, RUL-010 item 1: the admin's decider for the tie for the last spot. */
export function chooseTieDecider(queryClient: QueryClient, divisionId: string, decider: TieDecider) {
  return adminRequest(queryClient, async () =>
    read<{ decider: TieDecider; seed: number | null; chosen: string[] | null }>(
      await routes()['tie-decider'].$post({ param: { divisionId } }, jsonInit({ decider })),
      hasKey('decider'),
    ),
  );
}

export type QualifiersRule = QualifiersView['rule'];

/** BRK-002 item 1, RUL-009 item 1: how many advance, per group or a total for the division (`PUT .../qualifiers-rule`). */
export function saveQualifiersRule(queryClient: QueryClient, divisionId: string, rule: QualifiersRule) {
  return adminRequest(queryClient, async () =>
    read<QualifiersRule & { divisionId: string }>(
      await routes()['qualifiers-rule'].$put({ param: { divisionId } }, jsonInit(rule)),
      hasKey('mode'),
    ),
  );
}

/** RUL-010 Default (seed order): record the draw for level players of different groups. */
export function drawSeedTies(queryClient: QueryClient, divisionId: string) {
  return adminRequest(queryClient, async () =>
    read<{ drawn: number }>(await routes()['seed-draw'].$post({ param: { divisionId } }, jsonInit({})), hasKey('drawn')),
  );
}
