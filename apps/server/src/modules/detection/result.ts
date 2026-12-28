import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { licenceStatus, matchRegistry, type RegistryMatches, type RegistryPlayer } from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import { players, type MemberState, type Player } from '../registration/schema.js';
import { tournaments } from '../tournament/schema.js';
import { createLogger, type Logger } from '../../lib/logger.js';
import { withoutHarm } from './queue.js';
import { playerDetections, type DetectedPerson, type PlayerDetection } from './schema.js';

/** At most this many people are kept and shown for one player (DET-006 Default). */
export const MAX_KEPT_PEOPLE = 10;

/** What the matching needs to know of a player (DET-004). */
export function registryPlayer(player: Pick<Player, 'name' | 'age' | 'sex' | 'createdAt'>): RegistryPlayer {
  return { name: player.name, age: player.age, sex: player.sex, registrationYear: player.createdAt.getUTCFullYear() };
}

export type LicenceColumns = Pick<PlayerDetection, 'licenceUntil' | 'licenceActive'>;

/**
 * DET-010 item 3: the licence of the person of DET-006 item 4, that is the confirmed one, before a decision the only or the
 * likely one, after a rejection nobody. Both are null when there is no such person or their date cannot be read.
 */
export function licenceColumns(
  matches: RegistryMatches<DetectedPerson>,
  people: readonly DetectedPerson[],
  decided: Pick<PlayerDetection, 'decision' | 'decidedNumbers'>,
  tournamentDate: string,
): LicenceColumns {
  const person =
    decided.decision === 'rejected'
      ? undefined
      : decided.decision === 'confirmed'
        ? people.find((p) => decided.decidedNumbers.includes(p.number))
        : (matches.matches.length === 1 ? matches.matches[0] : matches.likely)?.person;
  const status = licenceStatus(person?.licenceUntil ?? null, tournamentDate);
  if (!person || status === 'unknown') return { licenceUntil: null, licenceActive: null };
  return { licenceUntil: person.licenceUntil, licenceActive: status === 'valid' };
}

/**
 * DET-008 item 2: whether a new finding puts a decided player back to "Na kontrolu": after a rejection, a registration number
 * not rejected before; after a confirmation, the confirmed person's licence active when it was not.
 */
export function reopens(
  decided: Pick<PlayerDetection, 'decision' | 'decidedNumbers' | 'licenceActive'>,
  people: readonly DetectedPerson[],
  tournamentDate: string,
  memberState: MemberState,
): boolean {
  if (decided.decision === 'rejected') return people.some((person) => !decided.decidedNumbers.includes(person.number));
  // A confirmed player who is already "SSTZ" leaves nothing to decide.
  if (decided.decision !== 'confirmed' || decided.licenceActive === true || memberState === 'sstz') return false;
  return people.some((person) => decided.decidedNumbers.includes(person.number) && licenceStatus(person.licenceUntil, tournamentDate) === 'valid');
}

type LicenceScope = { playerIds: readonly string[] } | { tournamentId: string };

/**
 * DET-010 item 3: writes the licence columns again after something that can change them: an edited age or sex, a decision or
 * another date of the tournament. The register is not asked. It runs in the caller's transaction, which never fails because of it
 * (DET-001 item 2).
 */
export async function refreshLicences(tx: Db, which: LicenceScope, logger: Pick<Logger, 'warn'> = createLogger()): Promise<void> {
  await withoutHarm(tx, (inner) => writeLicences(inner, which), logger);
}

async function writeLicences(tx: Db, which: LicenceScope): Promise<void> {
  const scope: SQL = 'playerIds' in which ? inArray(players.id, [...which.playerIds]) : eq(players.tournamentId, which.tournamentId);
  const rows = await tx
    .select({ detection: playerDetections, player: players, date: tournaments.date })
    .from(playerDetections)
    .innerJoin(players, eq(players.id, playerDetections.playerId))
    .innerJoin(tournaments, eq(tournaments.id, players.tournamentId))
    .where(and(scope, sql`jsonb_array_length(${playerDetections.people}) > 0`))
    .orderBy(players.id)
    .for('update', { of: playerDetections });
  for (const { detection, player, date } of rows) {
    const licence = licenceColumns(matchRegistry(registryPlayer(player), detection.people, date), detection.people, detection, date);
    if (licence.licenceUntil === detection.licenceUntil && licence.licenceActive === detection.licenceActive) continue;
    await tx.update(playerDetections).set(licence).where(eq(playerDetections.playerId, player.id));
  }
}
