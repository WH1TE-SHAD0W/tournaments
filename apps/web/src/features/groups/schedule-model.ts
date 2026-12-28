import { adminKey } from '../admin/admin-api';
import type { StandingsReply } from './api';
import { playerNameText, type NamedPlayer } from '@/lib/player-name';

/** The query key of a division's standings and fixtures: the console's standings read (DIV-008 AC1, DIV-013 item 4). */
export const standingsKey = (divisionId: string) => adminKey('groups', divisionId, 'schedule');

/** A locked group with its group-stage fixtures (DIV-008 AC1). Only locked groups have fixtures: before the lock there are none. */
export type GroupSchedule = StandingsReply['divisions'][number]['groups'][number];
/** One fixture of a group, as the RPC answers it. */
export type ScheduleFixture = GroupSchedule['fixtures'][number];

/**
 * The locked groups of one division, or an empty list when the read has no such division. Only the group-stage matches
 * stay in the schedule (DIV-008 AC1: the Berger matches are `stage` `group`); a playoff or decider match is not a group fixture.
 */
export function scheduleOf(reply: StandingsReply, divisionId: string): GroupSchedule[] {
  return (reply.divisions.find((division) => division.id === divisionId)?.groups ?? []).map((group) => ({
    ...group,
    fixtures: group.fixtures.filter((fixture) => fixture.stage === 'group'),
  }));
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
 * The members of a group that no fixture of the round names: in a Berger round of an odd group that is the one player
 * with a bye (RUL-004). A group that is even (or a locked group that lost a player) names whoever has no fixture in the
 * round, so an even group with a full round names nobody.
 */
export function restingNames(members: ReadonlyArray<{ playerId: string } & NamedPlayer>, fixtures: readonly ScheduleFixture[], round: number): string[] {
  const playing = new Set(
    fixturesOfRound(fixtures, round).flatMap((fixture) => [fixture.playerA?.id, fixture.playerB?.id]).filter((id): id is string => id !== undefined),
  );
  return members.filter((member) => !playing.has(member.playerId)).map(playerNameText);
}

/** One row of a group's standings, as the console's standings read answers it (RUL-007, RUL-008; no age, sex or contact). */
export type StandingRow = GroupSchedule['standings'][number];

/**
 * The standings of each locked group of one division, by group id (DIV-013 item 4): the rows in the server's order and
 * positions (players the ranking cannot separate share a position, RUL-008 item 5). Nothing is ranked here.
 */
export function standingsOf(reply: StandingsReply, divisionId: string): Map<string, StandingRow[]> {
  const groups = reply.divisions.find((division) => division.id === divisionId)?.groups ?? [];
  return new Map(groups.map((group) => [group.id, group.standings]));
}

/** The small tables that decided a tie in each locked group of one division, by group id (DSH-004 item 6), as the server gives them. */
export function smallTablesOf(reply: StandingsReply, divisionId: string): Map<string, GroupSchedule['smallTables']> {
  const groups = reply.divisions.find((division) => division.id === divisionId)?.groups ?? [];
  return new Map(groups.map((group) => [group.id, group.smallTables]));
}
