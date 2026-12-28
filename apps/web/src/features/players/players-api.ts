import type { OddNicknameReason } from '@tournaments/rules';
import { api } from '@/lib/api';
import type { ErrorCode } from '@tournaments/server/lib/errors';
import { RpcError } from '@/lib/rpc';
import { adminKey } from '../admin/admin-api';

/** Player status and source as the server stores them (`players.status`, `players.source`). */
export type PlayerStatus = 'active' | 'withdrawn' | 'waitlist' | 'pending';
export type PlayerSource = 'qr' | 'admin';
export type PlayerSex = 'M' | 'F' | 'other';
/** ADM-022: Off, Klub or SSTZ (`players.member_state`), in the order the screens list them. */
export const MEMBER_STATES = ['off', 'club', 'sstz'] as const;
export type MemberState = (typeof MEMBER_STATES)[number];

/**
 * DET-007: what the SSTZ check says about a player, in the order of the column "Overenie SSTZ" (item 7's table).
 * Admin-only, like everything read from the register.
 */
export const VERIFICATIONS = ['unchecked', 'waiting', 'manual_review', 'not_found', 'found', 'licence_inactive', 'licence_unknown', 'rejected', 'verified'] as const;
export type Verification = (typeof VERIFICATIONS)[number];
export interface DetectionMark {
  /** The red flag: "SSTZ" when clear, "SSTZ?" when unclear. */
  flag: 'clear' | 'unclear' | null;
  verification: Verification;
  confirmed: boolean;
}

/**
 * One player of the admin list. The list shows the AC1 fields; `phone` and `email` are kept only for the edit
 * form (the admin answer carries them; the list never renders them). `age` and `sex` are `null` when the player
 * did not give them (since #725). Age and sex are for the admin only: they never go into a URL or a cache key.
 */
export interface AdminPlayer {
  id: string;
  name: string;
  /** REG-008 items 1 and 14: false when the player is public under the nickname only; absent reads as true. */
  showName?: boolean;
  /** REG-008 item 6: null or absent when the player has none. */
  nickname?: string | null;
  /** REG-008 item 3: why the nickname does not look like one (computed by the server on read), or null. */
  oddNickname?: OddNicknameReason | null;
  age: number | null;
  sex: PlayerSex | null;
  status: PlayerStatus;
  source: PlayerSource;
  divisionId: string | null;
  /** DIV-012 item 1, ADM-003 item 1: the player's phase ("Fáza"); 1 when the answer leaves it out. */
  phase?: number;
  /** Moved by hand, and placed in a group: both decide where the player counts (DIV-001 item 7), so who is in no category. */
  divisionManual?: boolean;
  inGroup?: boolean;
  phone: string | null;
  email: string | null;
  /** When the player registered (`players.created_at`, ISO text): the waitlist and review order (REG-005 AC2). */
  createdAt: string | null;
  /**
   * The record's version (`players.updated_at`, ISO text to the millisecond): the delete sends it, and the server
   * refuses it when the record changed after this list was read (PRV-004). Optional only for hand-built records.
   */
  updatedAt?: string | null;
  /** ADM-018: a club player, marked by the admin; ranked in the group but never advances. Admin-only. */
  clubPlayer?: boolean;
  /** ADM-022: Off, Klub or SSTZ; absent only in hand-built records, which read as `clubPlayer` says. Admin-only. */
  memberState?: MemberState;
  /** DET-007; absent only in hand-built records. */
  detection?: DetectionMark;
  /** ADM-021: when the player was marked present (ISO text); null or absent means not present. Admin-only. */
  arrivedAt?: string | null;
  /** PRV-004: the anonymous row a deleted player with results leaves; nobody to mark present. */
  deleted?: boolean;
}

export interface AdminDivisionOption {
  id: string;
  name: string;
  /** The division's stage: in `started` a move names one of its groups, which are not locked yet (DIV-014 item 3). */
  stage?: string;
}

/**
 * What the list is filtered by. The name search (`q`, ADM-003 AC2, I18N-006) is answered by the server;
 * the division filter is `divisionId`, and `state` keeps only the players in one state, Off, Klub or SSTZ
 * (ADM-022 item 6); `arrived` keeps the active players who are present or those who are not, and `status` one of the
 * four statuses (ADM-003 item 6).
 * Empty values are left out of the request.
 */
export interface PlayersFilter {
  q?: string;
  divisionId?: string;
  state?: MemberState;
  arrived?: boolean;
  status?: PlayerStatus;
}

/** ADM-021 items 3 and 5: whom the attendance is about, the active players without the rows of deleted ones. */
export const hasAttendance = (player: AdminPlayer) => player.status === 'active' && player.deleted !== true;

/** Cache key of one list answer; under `adminKey()`, so a sign-out drops it with the others. */
export const playersKey = (filter: PlayersFilter) => [...adminKey('players', 'list'), filter] as const;

/** Prefix of every list answer: refreshing it refreshes all filtered lists. */
export const playersListPrefix = () => adminKey('players', 'list');

/** Cache key of the division options used by the filter. */
export const divisionOptionsKey = () => adminKey('players', 'divisions');

/** The body of `POST /api/admin/players` (REG-007 AC1), with the fields the route accepts. */
export interface NewPlayerInput {
  name: string;
  /** REG-008 items 1 and 14: a nickname goes only with a hidden name. */
  showName?: boolean;
  nickname?: string;
  age: number;
  sex: PlayerSex;
  phone?: string | null;
  email?: string | null;
  parentConsent?: boolean;
}

/** The body of `PATCH /api/admin/players/:id`: only the fields the admin changed, from the fields the route accepts. */
export interface PlayerEditInput {
  name?: string;
  showName?: boolean;
  nickname?: string;
  age?: number;
  sex?: PlayerSex;
  phone?: string | null;
  email?: string | null;
}

interface PlayerAnswer {
  id: string;
  name: string;
  showName?: boolean;
  nickname?: string | null;
  oddNickname?: OddNicknameReason | null;
  age: number | null;
  sex: string | null;
  status: string;
  source: string;
  divisionId: string | null;
  phone: string | null;
  email: string | null;
  phase?: number;
  divisionManual?: boolean;
  inGroup?: boolean;
  /** The server's Date, sent as text; typed loosely here because the typed client reads it as JSON. */
  createdAt?: unknown;
  updatedAt?: unknown;
  clubPlayer?: boolean;
  memberState?: MemberState;
  arrivedAt?: unknown;
  deleted?: boolean;
}

/** The player's state; an answer without one (an older server) says only whether they are a club player. */
export const memberStateOf = (player: Pick<PlayerAnswer, 'clubPlayer' | 'memberState'>): MemberState =>
  player.memberState ?? (player.clubPlayer === true ? 'club' : 'off');

function toAdminPlayer(player: PlayerAnswer): AdminPlayer {
  return {
    id: player.id,
    name: player.name,
    showName: player.showName !== false,
    nickname: player.nickname ?? null,
    oddNickname: player.oddNickname ?? null,
    age: player.age,
    sex: player.sex as PlayerSex | null,
    status: player.status as PlayerStatus,
    source: player.source as PlayerSource,
    divisionId: player.divisionId,
    phase: typeof player.phase === 'number' ? player.phase : 1,
    divisionManual: player.divisionManual === true,
    inGroup: player.inGroup === true,
    phone: player.phone,
    email: player.email,
    createdAt: typeof player.createdAt === 'string' ? player.createdAt : null,
    updatedAt: typeof player.updatedAt === 'string' ? player.updatedAt : null,
    clubPlayer: player.clubPlayer === true,
    memberState: memberStateOf(player),
    ...('detection' in player && player.detection ? { detection: player.detection as DetectionMark } : {}),
    arrivedAt: typeof player.arrivedAt === 'string' ? player.arrivedAt : null,
    deleted: player.deleted === true,
  };
}

export async function fetchPlayers(filter: PlayersFilter): Promise<AdminPlayer[]> {
  const query: Record<string, string> = {};
  if (filter.q) query.q = filter.q;
  if (filter.divisionId) query.divisionId = filter.divisionId;
  // ADM-022 item 6: the filter by state; left out when the admin wants every player.
  if (filter.state) query.state = filter.state;
  if (filter.arrived !== undefined) query.arrived = filter.arrived ? 'true' : 'false';
  if (filter.status) query.status = filter.status;
  const res = await api.api.admin.players.$get({ query });
  const body = await res.json();
  // A non-2xx answer was already thrown as RpcError by the RPC client (lib/rpc.ts).
  return body.players.map(toAdminPlayer);
}

/**
 * A player's personal link as an answer brings it: the token only in the first answer (REG-007 item 11), null when the
 * same request was repeated. It stays in memory: it is never stored in the admin's browser (REG-007 item 8).
 */
export interface PersonalLink {
  token: string | null;
  tournamentId: string | null;
}

const toPersonalLink = (answer: { personalToken?: string | null; tournamentId?: string }): PersonalLink => ({
  token: answer.personalToken ?? null,
  tournamentId: answer.tournamentId ?? null,
});

/** "Odkaz a QR" (REG-007 item 13): the player's current link; each read writes an audit entry, so only on a tap. */
export async function fetchPersonalLink(id: string): Promise<PersonalLink> {
  const res = await api.api.admin.players[':id']['personal-link'].$get({ param: { id } });
  const answer = await res.json();
  if ('code' in answer) throw new RpcError(res.status, answer.code, answer.field);
  return toPersonalLink(answer);
}

/**
 * "Nový odkaz" (REG-007 item 9): the old link stops working. No body: a repeat after a lost answer keeps the request id,
 * so the server makes one link only and answers without it.
 */
export async function renewPersonalLink(id: string): Promise<PersonalLink> {
  const res = await api.api.admin.players[':id']['personal-link'].$post({ param: { id } });
  const answer = await res.json();
  if ('code' in answer) throw new RpcError(res.status, answer.code, answer.field);
  return toPersonalLink(answer);
}

/**
 * Adds a player to the shared pool (REG-007 AC1). The request id comes from the RPC client: the same request sent
 * again after a lost answer keeps its id, so the server saves it once. `isDuplicate` is the REG-004 flag.
 */
export async function createPlayer(body: NewPlayerInput): Promise<{ player: AdminPlayer; isDuplicate: boolean; link: PersonalLink }> {
  const res = await api.api.admin.players.$post({ json: body });
  const answer = await res.json();
  if (!('player' in answer)) throw new RpcError(res.status, answer.code, answer.field);
  return { player: toAdminPlayer(answer.player), isDuplicate: answer.player.isDuplicate, link: toPersonalLink(answer) };
}

/** Edits a player (REG-007 AC1). The division never changes here; the route refuses it. */
export async function updatePlayer(id: string, body: PlayerEditInput): Promise<AdminPlayer> {
  // The route's body is read as JSON (the typed client has no body type for it): sent as text with its content type.
  const res = await api.api.admin.players[':id'].$patch({ param: { id } }, { init: { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } });
  const answer = await res.json();
  if (!('player' in answer)) throw new RpcError(res.status, answer.code, answer.field);
  return toAdminPlayer(answer.player);
}

/** Sets a player to Off, Klub or SSTZ (ADM-022); the request id comes from the RPC client. */
export async function setMemberState(id: string, state: MemberState): Promise<AdminPlayer> {
  // The route's body is read as JSON (the typed client has no body type for it), as in `updatePlayer`.
  const res = await api.api.admin.players[':id'].state.$put({ param: { id } }, { init: { body: JSON.stringify({ state }), headers: { 'content-type': 'application/json' } } });
  const answer = await res.json();
  if (!('player' in answer)) throw new RpcError(res.status, answer.code, answer.field);
  return toAdminPlayer(answer.player);
}

/** Marks a player as present or takes the mark back (ADM-021); the request id comes from the RPC client. */
export async function setArrived(id: string, arrived: boolean): Promise<AdminPlayer> {
  // The route's body is read as JSON (the typed client has no body type for it), as in `updatePlayer`.
  const res = await api.api.admin.players[':id'].arrived.$put({ param: { id } }, { init: { body: JSON.stringify({ arrived }), headers: { 'content-type': 'application/json' } } });
  const answer = await res.json();
  if (!('player' in answer)) throw new RpcError(res.status, answer.code, answer.field);
  return toAdminPlayer(answer.player);
}

/** What the withdrawal did to the player's matches (DIV-009 AC2): counts only, no names. */
export interface WithdrawAnswer {
  player: AdminPlayer;
  walkovers: number;
  matchesInPlay: number;
  matchesWithoutOpponent: number;
  matchesInClosedDivision: number;
}

/**
 * Withdraws a player (REG-007 AC1, DIV-009). No body: the request id is a function of the address, so the same
 * player's withdrawal repeated after a lost answer keeps its id and the server saves it once. An already withdrawn
 * player is answered as a success with the player (`status: withdrawn`).
 */
export async function withdrawPlayer(id: string): Promise<WithdrawAnswer> {
  const res = await api.api.admin.players[':id'].withdraw.$post({ param: { id } });
  const answer = await res.json();
  if (!('player' in answer)) throw new RpcError(res.status, answer.code, answer.field);
  // A reply stored before the counts existed has none: they read as 0.
  return {
    player: toAdminPlayer(answer.player),
    walkovers: answer.walkovers ?? 0,
    matchesInPlay: answer.matchesInPlay ?? 0,
    matchesWithoutOpponent: answer.matchesWithoutOpponent ?? 0,
    matchesInClosedDivision: answer.matchesInClosedDivision ?? 0,
  };
}

/** What the delete did (PRV-004): the record was removed, or kept as an anonymous placeholder because it has results. */
export interface DeleteAnswer {
  mode: 'removed' | 'anonymised';
  anonymisedAuditEntries: number;
}

/**
 * Deletes a player's data (PRV-004 items 1 and 3), `POST /api/admin/players/:id/delete` with `{ version }`. The request
 * id comes from the RPC client: it is a function of the address and the body, so the same delete sent again after a
 * lost answer keeps its id and the server answers it once. Refusals: 404 NOT_FOUND (unknown or already deleted) and
 * 409 STALE_VERSION (the record changed after the list was read).
 */
export async function deletePlayer(id: string, version: string): Promise<DeleteAnswer> {
  // The route's body is read as JSON (the typed client has no body type for it): sent as text with its content type.
  const res = await api.api.admin.players[':id'].delete.$post({ param: { id } }, { init: { body: JSON.stringify({ version }), headers: { 'content-type': 'application/json' } } });
  const answer: unknown = await res.json();
  if (!(typeof answer === 'object' && answer !== null && 'mode' in answer)) {
    const failure = answer as { code?: ErrorCode; field?: string };
    throw new RpcError(res.status, failure.code ?? 'INTERNAL_ERROR', failure.field);
  }
  const done = answer as DeleteAnswer;
  return { mode: done.mode, anonymisedAuditEntries: done.anonymisedAuditEntries };
}

/**
 * Accepts a pending or waitlisted player into the pool (REG-005 AC2). The answer carries only the id and the status:
 * the screen reads the lists again for the player's data. An already active player is answered as a success with
 * `status: active` (the server changes nothing). No body: the request id is a function of the address, so the same
 * player's accept repeated after a lost answer keeps its id and the server saves it once.
 */
export async function acceptPlayer(id: string): Promise<{ id: string; status: PlayerStatus }> {
  const res = await api.api.admin.players[':id'].accept.$post({ param: { id } });
  const answer = await res.json();
  if (!('player' in answer)) throw new RpcError(res.status, answer.code, answer.field);
  return { id: answer.player.id, status: answer.player.status as PlayerStatus };
}

/**
 * The division options for the filter come from the public tournament answer, which lists every division with
 * its id and name (the admin divisions route is not in the typed client yet). Names are public anyway.
 */
export async function fetchDivisionOptions(): Promise<AdminDivisionOption[]> {
  const res = await api.api.public.tournament.$get();
  const body = await res.json();
  if (!('divisions' in body)) return [];
  return body.divisions.map((division) => ({ id: division.id, name: division.name, stage: division.stage }));
}

/** The body of `POST /api/admin/divisions/move-players` (DIV-003 AC1 and AC2). Players are sent in id order. */
export interface BulkMoveInput {
  playerIds: string[];
  targetDivisionId: string;
  /** Required when the target division has started (DIV-003 Default, DIV-014 item 3). */
  targetGroupId?: string;
}

/** The server's answer: how many players moved, and the uneven-size warning when a group is off by more than one. */
export interface BulkMoveAnswer {
  movedCount: number;
  unevenWarning?: string;
}

/**
 * Moves the players in one transaction: all of them move or none does (DIV-003). The request id comes from the RPC
 * client: it is a function of the method, address and body, so the same selection and target repeated after a lost
 * answer keep their id and the server saves the move once; a changed selection or target gets a new id.
 */
export async function movePlayersToDivision(body: BulkMoveInput): Promise<BulkMoveAnswer> {
  const res = await api.api.admin.divisions['move-players'].$post({ json: body });
  const answer: unknown = await res.json();
  if (!(typeof answer === 'object' && answer !== null && 'movedCount' in answer)) {
    const failure = answer as { code?: ErrorCode; field?: string };
    throw new RpcError(res.status, failure.code ?? 'INTERNAL_ERROR', failure.field);
  }
  const moved = answer as BulkMoveAnswer;
  return { movedCount: moved.movedCount, unevenWarning: moved.unevenWarning };
}

/** One group of a division as the target choice needs it: whether it is locked. */
export interface TargetGroup {
  id: string;
  name: string;
  locked: boolean;
}

/** The groups of a division, read for the bulk move's target choice (DIV-007 groups read). */
export async function fetchTargetGroups(divisionId: string): Promise<TargetGroup[]> {
  const res = await api.api.admin.divisions[':id'].groups.$get({ param: { id: divisionId } });
  const body: unknown = await res.json();
  if (!Array.isArray(body)) {
    const failure = body as { code?: ErrorCode; field?: string };
    throw new RpcError(res.status, failure.code ?? 'INTERNAL_ERROR', failure.field);
  }
  return (body as { id: string; name: string; locked: boolean }[]).map((group) => ({ id: group.id, name: group.name, locked: group.locked }));
}

/** Cache key of a division's groups for the target choice. */
export const targetGroupsKey = (divisionId: string) => [...adminKey('players', 'target-groups'), divisionId] as const;
