import { and, eq, ne, sql } from 'drizzle-orm';
import { licenceStatus, matchRegistry, type LicenceStatus } from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import { DELETED_TOKEN_HASH, memberStateOf, players, type MemberState, type Player } from '../registration/schema.js';
import { queueState } from './queue.js';
import { registryPlayer } from './result.js';
import { playerDetections, type DetectionState, type PlayerDetection } from './schema.js';
import { SSTZ_REGISTER_URL } from './sstz-register.js';

/** What the organiser sees of the checks (DET-006, DET-007). For the console only: no public answer may use this (DET-009). */

export type LicenceView = 'active' | 'inactive' | 'unknown';
const LICENCE: Record<LicenceStatus, LicenceView> = { valid: 'active', expired: 'inactive', unknown: 'unknown' };

/** DET-007 item 7: the column "Overenie SSTZ", in the order of its table. */
export type Verification = 'unchecked' | 'waiting' | 'manual_review' | 'not_found' | 'found' | 'licence_inactive' | 'licence_unknown' | 'rejected' | 'verified';

export interface DetectedPersonView {
  number: string;
  name: string;
  birthYear: number | null;
  club: string | null;
  licenceUntil: string | null;
  licence: LicenceView;
  likely: boolean;
  /** DET-006 item 5. A note never hides anyone. */
  notes: Array<'BIRTH_YEAR' | 'SEX' | 'PARTIAL_NAME'>;
  /** The person's page in the register; null when this server uses the fake register, whose numbers belong to nobody we know. */
  registerUrl: string | null;
}

/** The part of it that the players list shows (DET-007). */
export interface DetectionMark {
  /** The red flag: "SSTZ" when clear, "SSTZ?" when unclear. */
  flag: 'clear' | 'unclear' | null;
  verification: Verification;
  confirmed: boolean;
}

export interface DetectionPlayerView {
  id: string;
  name: string;
  age: number | null;
  sex: string | null;
  status: Player['status'];
  memberState: MemberState;
  state: DetectionState;
  reason: string | null;
  group: 'to_check' | 'confirmed' | 'rejected' | 'none' | 'waiting';
  clarity: 'clear' | 'unclear' | null;
  flag: DetectionMark['flag'];
  verification: Verification;
  decision: PlayerDetection['decision'];
  decidedNumbers: string[];
  decidedAt: string | null;
  checkedAt: string | null;
  autoCheck: boolean;
  licenceOverride: boolean | null;
  licence: { status: LicenceView | 'several' | 'none'; until: string | null; byHand: boolean };
  foundCount: number;
  people: DetectedPersonView[];
}

/** A player nobody asked about has no row; it means the same as an untouched one. */
type Detection = Pick<
  PlayerDetection,
  'state' | 'reason' | 'people' | 'foundCount' | 'decision' | 'decidedNumbers' | 'decidedAt' | 'checkedAt' | 'licenceUntil' | 'licenceActive' | 'licenceOverride' | 'autoCheck'
>;
const NO_DETECTION: Detection = {
  state: 'unchecked', reason: null, people: [], foundCount: 0, decision: null, decidedNumbers: [], decidedAt: null, checkedAt: null,
  licenceUntil: null, licenceActive: null, licenceOverride: null, autoCheck: true,
};

function groupOf({ decision, state, decidedNumbers }: Detection, memberState: MemberState): DetectionPlayerView['group'] {
  if (decision) return decision;
  // DET-008 item 2: numbers without a decision are left only by a new finding that asks again, whatever the state.
  if (decidedNumbers.length > 0) return 'to_check';
  // DET-008 item 4: a state set by hand without a decision is listed under "Potvrdení".
  if (memberState !== 'off') return 'confirmed';
  if (state === 'found' || state === 'manual_review') return 'to_check';
  return state === 'none' ? 'none' : 'waiting';
}

export type DetectionPlayerRow = Pick<Player, 'id' | 'name' | 'age' | 'sex' | 'status' | 'memberState' | 'clubPlayer' | 'createdAt'>;

/**
 * DET-010 item 5: the order, the likely person, "clear" and the notes are worked out here, on every read, so an edited age,
 * sex or date shows at once. The licence of the player is the stored one (item 3), and what was set by hand wins (DET-011).
 */
export function detectionView(player: DetectionPlayerRow, stored: Detection | null, options: { date: string; realRegister: boolean }): DetectionPlayerView {
  const detection = stored ?? NO_DETECTION;
  const { decision, decidedNumbers, licenceOverride: override, people } = detection;
  const memberState = memberStateOf(player);
  const { matches, likely, clarity } = matchRegistry(registryPlayer(player), people, options.date);

  // DET-006 item 4: whose licence it is. The stored columns are already those of that person (`licenceColumns`), so a confirmed
  // person who is not among the people found, or was confirmed without a number, has an unknown one, never somebody else's.
  const ofPerson: LicenceView = detection.licenceActive === null ? 'unknown' : detection.licenceActive ? 'active' : 'inactive';
  const fromRegister: DetectionPlayerView['licence']['status'] =
    decision === 'rejected' ? 'none' : decision === 'confirmed' ? ofPerson : matches.length === 0 ? 'none' : matches.length === 1 || likely ? ofPerson : 'several';
  const licence: DetectionPlayerView['licence'] =
    override === null
      ? { status: fromRegister, until: fromRegister === 'active' || fromRegister === 'inactive' ? detection.licenceUntil : null, byHand: false }
      : // The date of the register is shown only where it does not contradict what was set by hand.
        { status: override ? 'active' : 'inactive', until: detection.licenceActive === override ? detection.licenceUntil : null, byHand: true };

  // DET-007: the licence that counts for the flag and the column. Before a decision one active person is enough; after it only
  // the confirmed one counts.
  const licences = matches.map((match) => LICENCE[licenceStatus(match.person.licenceUntil, options.date)]);
  const best: LicenceView = licences.includes('active') ? 'active' : licences.includes('unknown') ? 'unknown' : 'inactive';
  const byHand: LicenceView | null = override === null ? null : override ? 'active' : 'inactive';
  const counts: LicenceView | null = decision === 'confirmed' ? (byHand ?? ofPerson) : matches.length === 0 ? null : (byHand ?? best);

  let verification: Verification;
  if (memberState === 'sstz') verification = 'verified';
  else if (decision === 'rejected') verification = 'rejected';
  else if (counts !== null) verification = counts === 'active' ? 'found' : counts === 'unknown' ? 'licence_unknown' : 'licence_inactive';
  else if (detection.state === 'none' || detection.state === 'found') verification = 'not_found';
  else verification = detection.state;

  return {
    id: player.id,
    name: player.name,
    age: player.age,
    sex: player.sex,
    status: player.status,
    memberState,
    state: detection.state,
    reason: detection.state === 'manual_review' ? detection.reason : null,
    group: groupOf(detection, memberState),
    clarity,
    // Red until a person decides: in "Detekcie", or by marking the player "Klub" or "SSTZ" (DET-007 items 2 and 3).
    flag: counts === 'active' && decision === null && memberState === 'off' ? clarity : null,
    verification,
    decision,
    decidedNumbers,
    decidedAt: detection.decidedAt?.toISOString() ?? null,
    checkedAt: detection.checkedAt?.toISOString() ?? null,
    autoCheck: detection.autoCheck,
    licenceOverride: override,
    licence,
    foundCount: detection.foundCount,
    people: matches.map((match, i) => ({
      number: match.person.number,
      name: match.person.name,
      birthYear: match.person.birthYear,
      club: match.person.club,
      licenceUntil: match.person.licenceUntil,
      licence: licences[i]!,
      likely: match === likely,
      notes: [
        ...(match.distance !== null && match.distance > 1 ? (['BIRTH_YEAR'] as const) : []),
        ...(match.sexFits === false ? (['SEX'] as const) : []),
        ...(match.nameMatch === 'partial' ? (['PARTIAL_NAME'] as const) : []),
      ],
      registerUrl: options.realRegister && /^\d{1,10}$/.test(match.person.number) ? `${SSTZ_REGISTER_URL}/${match.person.number}` : null,
    })),
  };
}

export interface ViewContext {
  id: string;
  date: string;
  realRegister: boolean;
}

/** The players of a tournament with their checks, by name in Slovak order; deleted players are nobody (PRV-004). */
export async function detectionPlayers(db: Pick<Db, 'select'>, tournament: ViewContext, playerId?: string): Promise<DetectionPlayerView[]> {
  const rows = await db
    .select({ player: players, detection: playerDetections })
    .from(players)
    .leftJoin(playerDetections, eq(playerDetections.playerId, players.id))
    .where(and(eq(players.tournamentId, tournament.id), ne(players.personalTokenHash, DELETED_TOKEN_HASH), playerId === undefined ? undefined : eq(players.id, playerId)))
    .orderBy(sql`${players.name} COLLATE "sk_sk_icu"`, players.id);
  return rows.map(({ player, detection }) => detectionView(player, detection, tournament));
}

/** DET-007: the flag and the column of the players list, by player. */
export async function detectionMarks(db: Pick<Db, 'select'>, tournament: { id: string; date: string }): Promise<Map<string, DetectionMark>> {
  const list = await detectionPlayers(db, { ...tournament, realRegister: false });
  return new Map(list.map(({ id, flag, verification, decision }) => [id, { flag, verification, confirmed: decision === 'confirmed' }]));
}

export interface QueueView {
  state: 'idle' | 'running' | 'waiting' | 'stopped';
  waitUntil: string | null;
  /** "Overených X / Y" (DET-006 item 7): how many of the players whose check was asked for are done. */
  checked: number;
  total: number;
}

/** The queue as this tournament sees it: idle when none of its own players wait. */
export async function queueView(db: Db, tournamentId: string, now: Date = new Date()): Promise<QueueView> {
  const [count] = await db
    .select({
      total: sql<number>`(count(*) FILTER (WHERE ${playerDetections.state} <> 'unchecked'))::int`,
      waiting: sql<number>`(count(*) FILTER (WHERE ${playerDetections.state} = 'waiting'))::int`,
    })
    .from(playerDetections)
    .innerJoin(players, eq(players.id, playerDetections.playerId))
    .where(eq(players.tournamentId, tournamentId));
  const { total, waiting } = count!;
  const progress = { checked: total - waiting, total };
  if (waiting === 0) return { state: 'idle', waitUntil: null, ...progress };
  const queue = await queueState(db, now);
  return { state: queue.state, waitUntil: queue.state === 'waiting' ? queue.until.toISOString() : null, ...progress };
}
