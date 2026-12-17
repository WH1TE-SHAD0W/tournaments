/** One fixture of a group as the public standings read answers it (`GET /api/public/standings`, public fields only). */
export interface ScheduleFixture {
  id: string;
  round: number;
  status: 'scheduled' | 'called' | 'in_play' | 'completed' | 'walkover' | 'retired' | 'cancelled';
  called: boolean;
  playerA: { id: string; name: string } | null;
  playerB: { id: string; name: string } | null;
  tableLabel: string | null;
}

/** A locked group with its fixtures. Only locked groups are in the read: before the lock there is no schedule. */
export interface GroupSchedule {
  id: string;
  name: string;
  fixtures: ScheduleFixture[];
}

/** The part of the public standings read this screen uses. */
export interface StandingsReply {
  divisions: Array<{ id: string; groups: GroupSchedule[] }>;
}

/** The locked groups of one division, or an empty list when the read has no such division. */
export function scheduleOf(reply: StandingsReply, divisionId: string): GroupSchedule[] {
  return reply.divisions.find((division) => division.id === divisionId)?.groups ?? [];
}

/** The rounds of a group, ascending. The round is the server's field; the fixtures keep the server's order within a round. */
export function roundsOf(fixtures: readonly ScheduleFixture[]): number[] {
  return [...new Set(fixtures.map((fixture) => fixture.round))].sort((a, b) => a - b);
}

/** The fixtures of one round, in the order the server gives them. */
export function fixturesOfRound(fixtures: readonly ScheduleFixture[], round: number): ScheduleFixture[] {
  return fixtures.filter((fixture) => fixture.round === round);
}

/**
 * The player who rests in a round of an odd group (Berger gives every player one bye, RUL-004): the members of the group
 * that no fixture of that round names. An even group has no resting player, so it gives none.
 */
export function restingNames(members: ReadonlyArray<{ playerId: string; name: string }>, fixtures: readonly ScheduleFixture[], round: number): string[] {
  if (members.length % 2 === 0) return [];
  const playing = new Set(
    fixturesOfRound(fixtures, round).flatMap((fixture) => [fixture.playerA?.id, fixture.playerB?.id]).filter((id): id is string => id !== undefined),
  );
  return members.filter((member) => !playing.has(member.playerId)).map((member) => member.name);
}
