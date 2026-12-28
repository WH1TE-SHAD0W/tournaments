import type { RankingCriterion } from '@tournaments/rules';
import { api } from '@/lib/api';
import { adminKey } from '../admin/admin-api';
import { divisionsKey } from '../divisions/divisions-api';
import type { BestOf, PlayoffRow, SetupDetails } from './setup-model';

/** Cache key of the details: it starts with `admin`, so a sign-out drops it with the rest (see admin-api.ts). */
export const setupKey = adminKey('setup');

/** What the admin read answers: the saved details, the lifecycle status and the version to send back with a change. */
export interface SetupRecord extends SetupDetails {
  /** The tournament's id (#1030): its public, referee and registration addresses are built from it. */
  id: string;
  status: 'Draft' | 'Running' | 'Completed';
  /** ADM-004: whether a referee PIN is set. The server never sends the PIN or its hash. */
  refereePinSet: boolean;
  /** BUF-001: whether a buffet PIN is set; like the referee PIN, never the PIN or its hash. */
  buffetPinSet?: boolean;
  /** REG-001: whether the registration window is open. The server never sends the key with a read. */
  registrationOpen?: boolean;
  /** The stored settings as the admin reads them; `matchFormats` holds the DIV-010 best-of values. */
  settings: Record<string, unknown>;
  version: string;
}

/** Reads the tournament details behind the admin session (ADM-002 AC1). */
export async function fetchSetup(): Promise<SetupRecord> {
  const res = await api.api.admin.tournament.$get();
  return (await res.json()) as unknown as SetupRecord;
}

/**
 * Saves the changed fields (ADM-002 AC1). `expectedVersion` is the version the change was made against: if another
 * admin has changed the details since, the server refuses it (STALE_VERSION) and nothing is overwritten.
 */
export async function saveSetup(changes: Partial<SetupDetails>, expectedVersion: string): Promise<SetupRecord> {
  const res = await api.api.admin.tournament.$patch({ json: { ...changes, expectedVersion } });
  return (await res.json()) as unknown as SetupRecord;
}

/**
 * Sets or changes the shared referee PIN (ADM-004). The PIN goes in the request body only; it never reaches the query
 * cache, the URL or storage. The caller keeps it in memory until the answer is read. After a lost answer the request
 * layer (rpc.ts) keeps the same body for the retry, so the PIN stays in tab memory until that retry is answered.
 * `expectedVersion` is the version the admin was looking at.
 */
export async function saveRefereePin(pin: string, expectedVersion: string): Promise<SetupRecord> {
  const res = await api.api.admin.tournament.$patch({ json: { refereePin: pin, expectedVersion } });
  return (await res.json()) as unknown as SetupRecord;
}

/** The two shared PINs the setup screen sets: the referees' (ADM-004) and the buffet's (BUF-001). */
export type SharedPinKind = 'referee' | 'buffet';

/**
 * ADM-004 item 5, BUF-001 item 2: the current PIN, asked for only when the admin presses "Show PIN". The caller keeps it
 * in component state; it never goes into the query cache, the URL or storage (the answer is `Cache-Control: no-store`).
 */
export async function fetchSharedPin(kind: SharedPinKind): Promise<string> {
  const route = api.api.admin.tournament;
  const res = kind === 'buffet' ? await route['buffet-pin'].$get() : await route.pin.$get();
  return ((await res.json()) as { pin: string }).pin;
}

/** Sets or changes one of the shared PINs (ADM-004, BUF-001), as `saveRefereePin` does for the referees'. */
export async function saveSharedPin(kind: SharedPinKind, pin: string, expectedVersion: string): Promise<SetupRecord> {
  if (kind === 'referee') return saveRefereePin(pin, expectedVersion);
  const res = await api.api.admin.tournament.$patch({ json: { buffetPin: pin, expectedVersion } });
  return (await res.json()) as unknown as SetupRecord;
}

/**
 * ADM-004 item 5: the current referee PIN, asked for only when the admin presses "Show PIN". The caller keeps it in
 * component state; it never goes into the query cache, the URL or storage (the answer is `Cache-Control: no-store`).
 */
export async function fetchRefereePin(): Promise<string> {
  const res = await api.api.admin.tournament.pin.$get();
  return ((await res.json()) as { pin: string }).pin;
}

/**
 * Saves the tournament's match format (DIV-010 items 1 and 2): a `settings` change of `matchFormats` only, against the
 * version the admin was looking at (a different current version is refused with STALE_VERSION).
 */
export async function saveMatchFormats(
  matchFormats: { matchFormats: { group?: BestOf; playoffRows?: Partial<Record<PlayoffRow, BestOf>> } },
  expectedVersion: string,
): Promise<SetupRecord> {
  const res = await api.api.admin.tournament.$patch({ json: { settings: matchFormats, expectedVersion } });
  return (await res.json()) as unknown as SetupRecord;
}

/** A division as the admin reads it for the format screen: its stage and its stored best-of overrides. */
export interface DivisionFormatRecord {
  id: string;
  name: string;
  stage: 'pool' | 'started' | 'group_stage' | 'playoffs' | 'completed';
  bestOfOverrides: Record<string, unknown>;
  /** The age range, sex rule and pool order the list and name it (DIV-015 item 8). */
  minAge: number;
  sexRule: 'any' | 'male' | 'female';
  pool?: 'regular' | 'sstz';
}

/**
 * The divisions with their overrides. The divisions router is not chained into the typed client's type (see
 * features/divisions/divisions-api.ts), so the call is typed here; it still goes through the typed client.
 */
interface DivisionsGet {
  $get: () => Promise<Response>;
  ':id': { $patch: (args: { param: { id: string }; json: unknown }) => Promise<Response> };
}
const divisionRoutes = (api.api.admin as unknown as { divisions: DivisionsGet }).divisions;

/** Cache key shared with the divisions screen: the same answer, so both read one list. */
export const divisionFormatsKey = divisionsKey;

export async function fetchDivisionFormats(): Promise<DivisionFormatRecord[]> {
  const res = await divisionRoutes.$get();
  const body = (await res.json()) as unknown;
  return Array.isArray(body) ? (body as DivisionFormatRecord[]) : [];
}

/**
 * Saves a division's overrides as one whole (the server replaces `bestOfOverrides`). The value is sent as JSON text, so
 * the server keeps every key it is given, and the caller has built it from the list read just before the save.
 */
export async function saveDivisionFormat(divisionId: string, bestOfOverrides: Record<string, unknown>): Promise<unknown> {
  const res = await divisionRoutes[':id'].$patch({ param: { id: divisionId }, json: { bestOfOverrides: JSON.stringify(bestOfOverrides) } });
  return res.json();
}

/** The tournament settings a change may name (REG-005, RUL-007, RUL-008); only the keys a change names are sent. */
export interface TournamentSettingsChange {
  playerCap?: number | null;
  waitlistEnabled?: boolean;
  approvalMode?: boolean;
  phoneEnabled?: boolean;
  emailEnabled?: boolean;
  standingsPoints?: { winPoints?: number; playedLossPoints?: number; walkoverLossPoints?: number };
  tiebreakOrder?: RankingCriterion[];
  /** TAB-003 item 4: refills and blocked-head swaps wait for the admin's confirmation on the board. */
  tapToConfirm?: boolean;
  /** ADM-002 item 1: whether the TV card shows a player's used timeout (on when absent). */
  tvTimeoutIcon?: boolean;
  /** SPN-011: the support switch and bank details. */
  support?: { enabled?: boolean; iban?: string; recipient?: string; text?: string };
}

/**
 * Saves the changed tournament settings against the version the admin was looking at. `requestId` is the attempt's id (see
 * settings-attempt.ts): the same id is sent again only for the same attempt.
 */
export async function saveTournamentSettings(
  settings: Record<string, unknown>,
  expectedVersion: string,
  requestId: string,
): Promise<SetupRecord> {
  const res = await api.api.admin.tournament.$patch(
    { json: { settings: settings as TournamentSettingsChange, expectedVersion } },
    { headers: { 'X-Request-ID': requestId } },
  );
  return (await res.json()) as unknown as SetupRecord;
}
