import { api } from '@/lib/api';
import type { AdminDivision, PlayerMembership, RuleChange, SmallDivisionChoice } from './divisions-model';

/**
 * The divisions router is mounted under the admin API, but 'createDivisionsRoutes' is not chained, so the
 * server type does not carry its routes. These calls are typed here by hand; they still go through the one
 * typed client ('@/lib/api'), so the request id header and the error mapping apply.
 */
interface Json { json: unknown }
interface DivisionsRoutes {
  $get: () => Promise<Response>;
  $post: (args: Json) => Promise<Response>;
  ':id': {
    $patch: (args: { param: { id: string }; json: unknown }) => Promise<Response>;
    $delete: (args: { param: { id: string } }) => Promise<Response>;
    start: { $post: (args: { param: { id: string }; json: unknown }) => Promise<Response> };
    lock: { $post: (args: { param: { id: string }; json: unknown }) => Promise<Response> };
  };
  split: { $post: (args: Json) => Promise<Response> };
  'next-phase': { $post: (args: Json) => Promise<Response> };
  merge: { $post: (args: Json) => Promise<Response> };
}
const divisionsRoutes = (api.api.admin as unknown as { divisions: DivisionsRoutes }).divisions;

/** Cache keys: they start with `admin`, so a sign-out drops them with the rest (see admin-api.ts). */
export const divisionsKey = ['admin', 'divisions'] as const;
export const membershipKey = ['admin', 'divisions', 'membership'] as const;
/** The admin players list (owned by the players screen); a split or merge moves players, so it is refreshed too. */
export const playersKey = ['admin', 'players'] as const;

/** Lists the divisions of the current tournament (DIV-001). */
export async function fetchDivisions(): Promise<AdminDivision[]> {
  const res = await divisionsRoutes.$get();
  return (await res.json()) as unknown as AdminDivision[];
}

/** Lists the players with the fields that place them in a division and on the age timeline; contact details are not kept here. */
export async function fetchMembership(): Promise<PlayerMembership[]> {
  const res = await api.api.admin.players.$get({ query: {} });
  const body = (await res.json()) as unknown as {
    players: Array<{ id: string; divisionId: string | null; status: string; age?: number | null; sex?: string | null; phase?: number; divisionManual?: boolean; inGroup?: boolean; clubPlayer?: boolean }>;
  };
  return body.players.map((player) => ({
    id: player.id,
    divisionId: player.divisionId,
    status: player.status,
    age: player.age ?? null,
    sex: player.sex ?? null,
    phase: player.phase ?? 1,
    divisionManual: player.divisionManual ?? false,
    inGroup: player.inGroup === true,
    clubPlayer: player.clubPlayer === true,
  }));
}

/**
 * DIV-003 AC1: creates a division (only from a phase's timeline, which sends its `phase`, DIV-012 item 4). The id comes from the caller and is kept across retries of the same input
 * (see `attemptId` in DivisionsScreen.tsx), so a lost answer cannot make a second division.
 */
export async function createDivision(id: string, input: { name: string; minAge: number; maxAge: number; sexRule: AdminDivision['sexRule']; phase?: number }) {
  const res = await divisionsRoutes.$post({ json: { id, ...input } });
  return res.json();
}

/**
 * The rules pop-up's save (#1116): DIV-001 AC2 (age range, sex rule), DIV-005 AC1 (group size or count) and DIV-010 AC2
 * (the division's best-of overrides, as one JSON text). Only the fields in `body` are sent, so another admin's change
 * to another field is not overwritten (the server keeps no version of a division).
 */
export async function updateDivisionRules(id: string, body: Record<string, unknown>) {
  const res = await divisionsRoutes[':id'].$patch({ param: { id }, json: body });
  return res.json();
}

/**
 * DIV-005 item 3: saves the admin's choice for a division under 6 players through the same PATCH route. A failed send keeps
 * the previous choice on the server; a retry after no answer or a 520+ answer keeps its request id (rpc.ts customFetch).
 */
export async function saveSmallDivisionChoice(id: string, choice: SmallDivisionChoice) {
  const res = await divisionsRoutes[':id'].$patch({ param: { id }, json: { smallDivisionChoice: choice } });
  return res.json();
}

/**
 * DIV-001 AC2, DIV-003 AC1: saves part of an edit made on the age timeline (#1112): a new range, sex rule or name in one
 * PATCH. Only the given fields are sent; the server refuses a division that has left the pool (MATCH_LOCKED).
 */
export async function patchDivision(id: string, change: RuleChange & { name?: string }) {
  const res = await divisionsRoutes[':id'].$patch({ param: { id }, json: change });
  return res.json();
}

/**
 * DIV-003 AC1 (#1115): deletes a division from its card. The screen offers it only for an empty division in the pool;
 * the server refuses one that has left the pool (MATCH_LOCKED).
 */
export async function deleteDivision(id: string) {
  const res = await divisionsRoutes[':id'].$delete({ param: { id } });
  return res.ok;
}

/** DIV-003 AC1: renames a division that has not locked its groups. */
export async function renameDivision(id: string, name: string) {
  const res = await divisionsRoutes[':id'].$patch({ param: { id }, json: { name } });
  return res.json();
}

/**
 * DIV-003 AC1: splits a division. The new division takes the given players and the rule of its source;
 * the server refuses a source whose groups are locked.
 */
export async function splitDivision(id: string, input: {
  sourceDivisionId: string;
  newName: string;
  minAge: number;
  maxAge: number;
  sexRule: AdminDivision['sexRule'];
  playerIds: string[];
  /** DIV-001 item 6: a timeline split places players by age, so the server does not mark them as moved by hand. */
  byAge?: boolean;
}) {
  const res = await divisionsRoutes.split.$post({
    json: {
      sourceDivisionId: input.sourceDivisionId,
      newDivision: {
        id,
        name: input.newName,
        minAge: input.minAge,
        maxAge: input.maxAge,
        sexRule: input.sexRule,
      },
      playerIds: input.playerIds,
      ...(input.byAge ? { byAge: true } : {}),
    },
  });
  return res.json();
}

/** DIV-003 AC1: merges the source divisions into the target; their players move and the sources are removed. */
export async function mergeDivisions(sourceDivisionId: string, targetDivisionId: string) {
  const res = await divisionsRoutes.merge.$post({
    json: { sourceDivisionIds: [sourceDivisionId], targetDivisionId },
  });
  return res.json();
}

/** What `POST /start` answers (DIV-004 AC3): the started division, its groups, and the uneven-groups warning, if any. */
export interface StartReply {
  division: AdminDivision;
  unevenWarning?: string;
}

/** What `POST /lock` answers (DIV-008): the locked groups and the number of matches created. */
export interface LockReply {
  groups: Array<{ id: string; name: string; locked: boolean }>;
  matchesCount: number;
}

/**
 * DIV-004 AC3: starts a division from `pool` (takes the players it counts, generates its groups and records the start time; registration stays open, #1317).
 * DIV-011 (#1113): the picked seeds go with it, best first; none picked sends an empty body as before. An identical
 * unanswered request is sent again with the same request id (rpc.ts).
 */
export async function startDivisionStage(id: string, seedPlayerIds: readonly string[] = []): Promise<StartReply> {
  const res = await divisionsRoutes[':id'].start.$post({ param: { id }, json: seedPlayerIds.length > 0 ? { seedPlayerIds: [...seedPlayerIds] } : {} });
  return (await res.json()) as unknown as StartReply;
}

/**
 * DIV-008: locks the groups of a division from `started` and creates its matches. The server refuses a division
 * that moved on or whose groups are not complete (see stage-model.ts `moveFailureOf`).
 */
export async function lockDivisionStage(id: string): Promise<LockReply> {
  const res = await divisionsRoutes[':id'].lock.$post({ param: { id }, json: {} });
  return (await res.json()) as unknown as LockReply;
}

/** What `POST /divisions/next-phase` answers (DIV-012 item 3): the new phase and the counts it moved. */
export interface NextPhaseReply {
  phase: number;
  movedPlayerCount: number;
  movedDivisionCount: number;
  createdDivisionId: string | null;
}

/**
 * DIV-012 item 3: "Vytvoriť ďalšiu fázu". The body is empty; the request id comes from the typed client (rpc.ts), and an
 * unanswered request is sent again with the same id, so a retry cannot create two phases.
 */
export async function createNextPhase(): Promise<NextPhaseReply> {
  const res = await divisionsRoutes['next-phase'].$post({ json: {} });
  return (await res.json()) as unknown as NextPhaseReply;
}
