import type { QueryClient } from '@tanstack/react-query';
import type { Bracket, BracketMode, PlayerComparison } from '@tournaments/rules';
import { api } from '@/lib/api';
import { RpcError } from '@/lib/rpc';
import type { ErrorCode } from '@tournaments/server/lib/errors';
import { adminKey, adminRequest } from '../admin/admin-api';
import type { ConsoleBracket, ConsoleBracketMatch } from '../../../../server/src/modules/public/console-reads';

export type { Bracket, BracketMode, ConsoleBracketMatch, PlayerComparison };
export type TieDecider = 'play_in' | 'mini_round_robin' | 'draw';

/*
 * The answers as the server's playoffs module sends them (`compute.ts` QualifiersView, `service.ts`
 * BracketPreviewView). The server package exports only its RPC type, so the shapes the screen reads are written here.
 */
export interface PlayerRef {
  playerId: string;
  name: string;
  /** REG-008 item 6: null or absent when the player has none. */
  nickname?: string | null;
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
  /** BRK-002 item 4: one group with a bracket sends every eligible player on. An older answer leaves it out. */
  everyone?: boolean;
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
    /** How many of them go through; null while the comparison between groups decides it. */
    spots: number | null;
    /** The tie crosses the cut, so the admin chooses its decider (RUL-010 item 5); false: the draw orders it. */
    heldBack: boolean;
    decider: LastSpotDecider | null;
  }>;
  /** Ties inside a group a decider has ordered; `chosen` go through. Absent in an older answer. */
  settledGroupTies?: Array<{ groupId: string; groupName: string; players: PlayerRef[]; decider: LastSpotDecider }>;
  /** Level players wait for the recorded draw, also while other ties are open. Absent in an older answer. */
  drawPending?: boolean;
  lastSpotTie: LastSpotTie | null;
  /**
   * BRK-004 item 7, ADM-019 item 4: per group, the club players skipped at qualification (ADM-018) and the eligible
   * player who moved up into each spot they would have taken; `movedUp` is null when the spot stayed empty. A group
   * without a skipped club player has no entry. Optional: an older server leaves it out, which reads as none.
   */
  skipped?: SkippedGroup[];
}

/** One skipped club player and the eligible player who took their spot (null when nobody moved up). */
export interface SkippedPair {
  skipped: { playerId: string; name: string; nickname?: string | null };
  movedUp: { playerId: string; name: string; nickname?: string | null } | null;
}

export interface SkippedGroup {
  groupId: string;
  groupName: string;
  pairs: SkippedPair[];
}

export type BracketBlocker = 'group_stage_incomplete' | 'small_division' | 'not_settled' | 'confirmed' | 'too_few_qualifiers' | 'invalid_qualifiers';

export interface BracketPreviewView {
  divisionId: string;
  status: QualifiersStatus;
  canConfirm: boolean;
  blocker: BracketBlocker | null;
  defaultMode: BracketMode;
  version: string | null;
  qualifiers: Array<{ seed: number; playerId: string; name: string; nickname?: string | null; groupId: string; groupName: string }>;
  countsSameInBothModes: boolean | null;
  players: PlayerComparison[];
  brackets: Record<BracketMode, Bracket> | null;
}

/**
 * BRK-001 item 2: one group match that is not finished, as `GET .../unplayed-matches` sends it (`forceGroupStage.ts`
 * UnplayedMatch). Names are admin-only here; `version` is what the walkover or the cancellation sends back, and
 * `forceable` is false for a match in play (its referee ends it, or the admin takes it over first).
 */
export interface UnplayedMatch {
  id: string;
  version: number;
  status: 'scheduled' | 'called' | 'in_play';
  round: number;
  groupId: string | null;
  groupName: string | null;
  tableLabel: string | null;
  playerA: { id: string; name: string; nickname?: string | null };
  playerB: { id: string; name: string; nickname?: string | null };
  forceable: boolean;
}

export interface UnplayedMatchesView {
  divisionId: string;
  stage: string;
  matches: UnplayedMatch[];
}

/** BRK-001 item 1: the group stage after a forced action (`groupStage.ts`); `bracketOpen` once nothing is left. */
export interface GroupStageView {
  divisionId: string;
  stage: string;
  complete: boolean;
  totalMatches: number;
  unfinishedMatches: number;
  bracketOpen: boolean;
}

/** Why the placings are not fixed yet (`finalPlacings` in packages/rules). */
export type PlacingsWaitReason = 'no_final' | 'final_not_decided' | 'third_place_not_decided' | 'winner_not_in_match';

/**
 * BRK-006 item 1: the division's placings as `GET .../placings` sends them (`service.ts` FinalPlacingsView): places 1 to
 * 4 (fewer without a third-place match) once the final and the third-place match are decided, with the `version` that
 * completing the division must echo.
 */
export interface FinalPlacingsView {
  divisionId: string;
  stage: string;
  status: 'no_bracket' | 'waiting' | 'fixed' | 'completed';
  reason: string | null;
  canComplete: boolean;
  version: string | null;
  placings: Array<{ place: number; playerId: string; name: string; nickname?: string | null }>;
}

/** Cache keys under `adminKey()`, so a sign-out drops them with the other admin answers. */
export const qualifiersKey = (divisionId: string) => adminKey('playoffs', divisionId, 'qualifiers');
export const previewKey = (divisionId: string) => adminKey('playoffs', divisionId, 'bracket-preview');
export const placingsKey = (divisionId: string) => adminKey('playoffs', divisionId, 'placings');
export const unplayedKey = (divisionId: string) => adminKey('playoffs', divisionId, 'unplayed-matches');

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
  Record<'qualifiers' | 'bracket-preview' | 'bracket' | 'tie-decider' | 'seed-draw' | 'qualifiers-rule' | 'placings' | 'complete', Endpoint>
>;
const routes = () => (api.api.admin as unknown as { playoffs: PlayoffsRoutes }).playoffs[':divisionId'];

/** `/:divisionId/unplayed-matches` and its two actions per match (BRK-001 item 2, `forceGroupStage.ts`). */
interface UnplayedRoutes {
  $get: (args: { param: { divisionId: string } }) => Promise<Response>;
  ':matchId': Record<
    'walkover' | 'cancel',
    { $post: (args: { param: { divisionId: string; matchId: string } }, options?: { init?: RequestInit }) => Promise<Response> }
  >;
}
const unplayedRoutes = () =>
  (api.api.admin as unknown as { playoffs: Record<':divisionId', { 'unplayed-matches': UnplayedRoutes }> }).playoffs[':divisionId'][
    'unplayed-matches'
  ];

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

/** What the admin chose: a decider for the tie inside `groupId`, or without it for the tie for the last spot. */
export interface DeciderChoice {
  decider: TieDecider;
  groupId?: string;
}

/** BRK-003 item 1, RUL-010 items 1 and 5: the admin's decider for a tie. */
export function chooseTieDecider(queryClient: QueryClient, divisionId: string, choice: DeciderChoice) {
  return adminRequest(queryClient, async () =>
    read<{ decider: TieDecider; seed: number | null; chosen: string[] | null }>(
      await routes()['tie-decider'].$post({ param: { divisionId } }, jsonInit(choice)),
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

/** RUL-010 Default (seed order): record the draw for level players who all go through. */
export function drawSeedTies(queryClient: QueryClient, divisionId: string) {
  return adminRequest(queryClient, async () =>
    read<{ drawn: number }>(await routes()['seed-draw'].$post({ param: { divisionId } }, jsonInit({})), hasKey('drawn')),
  );
}

const isPlacings = (body: unknown) =>
  hasKey('status')(body) && Array.isArray((body as { placings?: unknown }).placings);

/** BRK-006 item 1: the division's final placings (`GET .../placings`). */
export function fetchPlacings(queryClient: QueryClient, divisionId: string): Promise<FinalPlacingsView> {
  return adminRequest(queryClient, async () => read<FinalPlacingsView>(await routes().placings.$get({ param: { divisionId } }), isPlacings));
}

/** BRK-006 item 1: move the division to `completed`, with the placings' version (the optimistic lock). */
export function completeDivision(queryClient: QueryClient, divisionId: string, version: string): Promise<FinalPlacingsView> {
  return adminRequest(queryClient, async () =>
    read<FinalPlacingsView>(await routes().complete.$post({ param: { divisionId } }, jsonInit({ version })), isPlacings),
  );
}

const isUnplayed = (body: unknown) => hasKey('matches')(body) && Array.isArray((body as { matches?: unknown }).matches);
const hasGroupStage = (body: unknown) => hasKey('groupStage')(body) && hasKey('bracketOpen')((body as { groupStage?: unknown }).groupStage);

/** BRK-001 item 2: the division's group matches still scheduled, called or in play (`GET .../unplayed-matches`). */
export function fetchUnplayedMatches(queryClient: QueryClient, divisionId: string): Promise<UnplayedMatchesView> {
  return adminRequest(queryClient, async () => read<UnplayedMatchesView>(await unplayedRoutes().$get({ param: { divisionId } }), isUnplayed));
}

/** What the admin does with one unplayed match: a walkover for side A or B, or a cancellation. */
export type ForceAction = { kind: 'walkover'; winner: 'A' | 'B' } | { kind: 'cancel' };

/**
 * BRK-001 item 2, PLT-001: record one unplayed group match as a walkover or cancel it, with the match's version (the
 * optimistic lock); the typed client adds the request id. Answers with the group stage after it.
 */
export function forceUnplayedMatch(
  queryClient: QueryClient,
  divisionId: string,
  match: { id: string; version: number },
  action: ForceAction,
): Promise<{ groupStage: GroupStageView }> {
  const param = { divisionId, matchId: match.id };
  const body = action.kind === 'walkover' ? { version: match.version, winner: action.winner } : { version: match.version };
  return adminRequest(queryClient, async () =>
    read<{ groupStage: GroupStageView }>(await unplayedRoutes()[':matchId'][action.kind].$post({ param }, jsonInit(body)), hasGroupStage),
  );
}

/** The console's bracket of the page's tournament (DSH-005 shape), with real names and nicknames (REG-008 item 6). */
export async function fetchConsoleBracket(signal?: AbortSignal): Promise<ConsoleBracket> {
  const res = await api.api.admin.play.bracket.$get({ query: {} }, { init: { signal } });
  if (!res.ok) throw new Error('bracket');
  return (await res.json()) as ConsoleBracket;
}
