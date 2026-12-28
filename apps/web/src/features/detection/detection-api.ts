import { api } from '@/lib/api';
import { RpcError } from '@/lib/rpc';
import { adminKey } from '../admin/admin-api';

/** The answer of the organiser's detection routes (#1660). Organiser only: none of it is ever public (DET-009). */
export type CheckState = 'unchecked' | 'waiting' | 'found' | 'none' | 'manual_review';
export type DetectionGroup = 'to_check' | 'confirmed' | 'rejected' | 'none' | 'waiting';
export type ManualReason = 'RATE_LIMITED' | 'SESSION_EXPIRED' | 'REFUSED' | 'UNAVAILABLE' | 'TIMEOUT' | 'FORMAT_CHANGED' | 'TOO_MANY' | 'NAME_TOO_SHORT';
export type LicenceStatus = 'active' | 'inactive' | 'unknown' | 'several' | 'none';
export type PersonNote = 'BIRTH_YEAR' | 'SEX' | 'PARTIAL_NAME';
export type QueueState = 'idle' | 'running' | 'waiting' | 'stopped';

export interface DetectionPerson {
  number: string;
  name: string;
  birthYear: number | null;
  club: string | null;
  licenceUntil: string | null;
  licence: 'active' | 'inactive' | 'unknown';
  likely: boolean;
  notes: PersonNote[];
  registerUrl: string | null;
}

export interface DetectionPlayer {
  id: string;
  name: string;
  age: number | null;
  sex: 'M' | 'F' | 'other' | null;
  status: 'active' | 'pending' | 'waitlist' | 'withdrawn';
  memberState: 'off' | 'club' | 'sstz';
  state: CheckState;
  reason: ManualReason | null;
  group: DetectionGroup;
  clarity: 'clear' | 'unclear' | null;
  flag: 'clear' | 'unclear' | null;
  decision: 'confirmed' | 'rejected' | null;
  decidedNumbers: string[];
  checkedAt: string | null;
  autoCheck: boolean;
  licenceOverride: boolean | null;
  licence: { status: LicenceStatus; until: string | null; byHand: boolean };
  foundCount: number;
  people: DetectionPerson[];
}

export interface DetectionQueue {
  state: QueueState;
  waitUntil: string | null;
  checked: number;
  total: number;
}

export interface Detections {
  detectionOn: boolean;
  available: boolean;
  registerUrl: string;
  queue: DetectionQueue;
  players: DetectionPlayer[];
}

export const detectionsKey = adminKey('detections');

// The routes' types arrive with #1660; until then the typed client is told their shape here. It is still the one client,
// so request ids, errors and the console's tournament scoping are the same as for every other admin request.
type Json = { json: () => Promise<unknown> };
type Write = (args?: unknown, options?: { init: RequestInit }) => Promise<Json & { status: number }>;
/** DET-008, DET-011 item 3: confirm a person (found, typed by hand or none), reject, or take the decision back. */
export type DecisionInput =
  | { decision: 'confirmed'; number?: string; typed?: boolean; confirmClub?: boolean; sstz: boolean }
  | { decision: 'rejected' }
  | { decision: null };
interface DetectionRoutes {
  $get: () => Promise<Json & { status: number }>;
  'check-all': { $post: Write };
  run: { $post: Write };
  switch: { $put: Write };
  ':playerId': { check: { $post: Write }; licence: { $put: Write }; 'auto-check': { $put: Write }; decision: { $put: Write } };
}
const routes = () => (api.api.admin as unknown as { detections: DetectionRoutes }).detections;

/** A 2xx answer without the expected part is a broken one, not an empty one. */
async function read<T>(response: Promise<Json & { status: number }>, part: string): Promise<T> {
  const res = await response;
  const body = (await res.json()) as Record<string, unknown> | null;
  if (!body || !(part in body)) throw new RpcError(res.status, 'INTERNAL_ERROR');
  return body as T;
}

const body = (value: unknown) => ({ init: { body: JSON.stringify(value), headers: { 'content-type': 'application/json' } } });

export const fetchDetections = () => read<Detections>(routes().$get(), 'players');
export const checkAll = () => read<{ queued: number }>(routes()['check-all'].$post(), 'queued');
export const runNow = () => read<{ queue: DetectionQueue }>(routes().run.$post(), 'queue');
export const setSwitch = (on: boolean) => read<{ detectionOn: boolean; queued: number }>(routes().switch.$put({}, body({ on })), 'detectionOn');
export const checkPlayer = (playerId: string) =>
  read<{ player: DetectionPlayer }>(routes()[':playerId'].check.$post({ param: { playerId } }), 'player');
export const setLicence = (playerId: string, override: boolean | null) =>
  read<{ player: DetectionPlayer }>(routes()[':playerId'].licence.$put({ param: { playerId } }, body({ override })), 'player');
export const setAutoCheck = (playerId: string, on: boolean) =>
  read<{ player: DetectionPlayer }>(routes()[':playerId']['auto-check'].$put({ param: { playerId } }, body({ on })), 'player');
export const setDecision = (playerId: string, input: DecisionInput) =>
  read<{ player: DetectionPlayer }>(routes()[':playerId'].decision.$put({ param: { playerId } }, body(input)), 'player');
