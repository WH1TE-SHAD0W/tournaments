import { asc, eq } from 'drizzle-orm';
import type { Db } from '../../lib/db.js';
import { findPlayerByPersonalToken } from '../registration/service.js';
import { getLatestServingAt } from '../buffet/service.js';
import { groups, groupMemberships } from '../divisions/group-schema.js';
import { getPublicStandings } from './standings.js';
import { getOpenTableQueues, getPlayerFixtures, type PlayerFixtureRow } from './matches.js';
import type { PlayerMatch, PublicFixture, PublicPlayerPage } from './schemas.js';

/** The "next match" order: a match in play first, then the one called, then the next scheduled ('scheduled' last). */
const NEXT_RANK: Record<string, number> = { in_play: 0, called: 1, scheduled: 2 };

/**
 * One player's page (REG-003 item 3, DSH-006, TAB-005), found by the hash of the personal-link token. Null when
 * no record has that token (unknown, malformed, deleted or merged away: all one answer, PRV-004 / REG-004).
 * Read in one repeatable-read transaction: the lookup, the membership, the division and its standings (the
 * same `getPublicStandings` code the dashboard uses), and the player's matches. Names and results only, plus the
 * derived `ineligible` flag of ADM-019 item 5 (a club player plays outside qualification, ADM-018) and the time of the
 * player's own latest serving (SPN-009).
 */
export async function getPublicPlayerPage(db: Db, token: string, tournamentId?: string): Promise<PublicPlayerPage | null> {
  return db.transaction(
    async (tx) => {
      const scope = tx as unknown as Db;
      // REG-003 item 5: under `/t/<id>/` a token of another tournament is the same not-found as an unknown one.
      const player = await findPlayerByPersonalToken(scope, token, tournamentId);
      if (!player) return null;

      const [membership] = await scope
        .select({ groupId: groupMemberships.groupId, groupName: groups.name, locked: groups.locked })
        .from(groupMemberships)
        .innerJoin(groups, eq(groupMemberships.groupId, groups.id))
        .where(eq(groupMemberships.playerId, player.id))
        .orderBy(asc(groups.name), asc(groups.id))
        .limit(1);

      // A player without a division has no standings; the standings call returns the division and its groups.
      // #1064: the standings of the player's own tournament, not the current one (DSH-001 item 5).
      const standings = player.divisionId ? await getPublicStandings(scope, { divisionId: player.divisionId }, player.tournamentId) : null;
      const division = standings?.divisions[0] ?? null;

      // A group the admin has not locked stays hidden, as on the dashboard (DSH-004).
      const shownGroup = membership?.locked
        ? division?.groups.find((g) => g.id === membership.groupId) ?? null
        : null;
      const ownRow = shownGroup?.standings.find((row) => row.playerId === player.id) ?? null;

      const fixtureRows = await getPlayerFixtures(scope, player.id);
      const list = fixtureRows.map((r) => toPlayerMatch(r.fixture, player.id, r.tableId));
      const tableIds = [...new Set(fixtureRows.map((r) => r.tableId).filter((t): t is string => t !== null))];
      const ranks = rankAtTables(await getOpenTableQueues(scope, tableIds));
      const nextMatch = pickNext(fixtureRows, list, ranks);
      const calledMatch = list.find((m) => m.status === 'called') ?? null;

      return {
        player: { id: player.id, name: player.name, withdrawn: player.status === 'withdrawn' },
        // ADM-019 item 5 and its Default: the card's "Hráš mimo postupu" note comes from this flag, which sits with
        // the player's group position; the mark itself and the word "klub" never leave the server (PRV-001 item 5).
        ineligible: player.clubPlayer === true,
        division: division ? { id: division.id, name: division.name, stage: division.stage } : null,
        group: shownGroup
          ? {
              id: shownGroup.id,
              name: shownGroup.name,
              position: ownRow?.position ?? null,
              tied: ownRow ? ownRow.tied : null,
              standings: shownGroup.standings,
            }
          : null,
        matches: list,
        nextMatch,
        called: calledMatch ? { matchId: calledMatch.id, tableLabel: calledMatch.tableLabel, opponent: calledMatch.opponent } : null,
        latestServingAt: await getLatestServingAt(scope, player.tournamentId, player.id),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}

/**
 * A fixture from the player's side. A cancelled match has no sets, result or winner; a walkover keeps the sets
 * `buildFixture` counts (RUL-014). A player missing from a slot (a bye, a playoff not yet known) has no opponent.
 */
export function toPlayerMatch(f: PublicFixture, me: string, tableId: string | null): PlayerMatch {
  const iAmA = f.playerA?.id === me;
  const opponent = iAmA ? f.playerB : f.playerA;
  if (f.status === 'cancelled') {
    return {
      id: f.id, stage: f.stage, round: f.round, status: f.status, called: false, opponent, tableLabel: f.tableLabel, tableId,
      sets: [], setsWon: null, setsLost: null, winner: null,
    };
  }
  return {
    id: f.id,
    stage: f.stage,
    round: f.round,
    status: f.status,
    called: f.called,
    opponent,
    tableLabel: f.tableLabel,
    tableId,
    sets: f.sets.map((s) => (iAmA ? { mine: s.pointsA, theirs: s.pointsB } : { mine: s.pointsB, theirs: s.pointsA })),
    setsWon: iAmA ? f.setsWonA : f.setsWonB,
    setsLost: iAmA ? f.setsWonB : f.setsWonA,
    winner: f.winnerId === null ? null : f.winnerId === me ? 'me' : 'opponent',
  };
}

/**
 * Each open match's place in its own table's queue (1 = first), counted over every open match at that table, not
 * only this player's. Queue positions are compared within one table only. Internal: never in the response.
 */
export function rankAtTables(queue: ReadonlyArray<{ id: string; tableId: string; queuePosition: number | null }>): Map<string, number> {
  const byTable = new Map<string, Array<{ id: string; queuePosition: number | null }>>();
  for (const q of queue) {
    const list = byTable.get(q.tableId) ?? [];
    list.push(q);
    byTable.set(q.tableId, list);
  }
  const ranks = new Map<string, number>();
  for (const list of byTable.values()) {
    list.sort((a, b) => (a.queuePosition ?? Infinity) - (b.queuePosition ?? Infinity) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    list.forEach((q, i) => ranks.set(q.id, i + 1));
  }
  return ranks;
}

/**
 * The next match: in play, then called, then scheduled. Among scheduled matches a match with a table comes before one
 * without; then the lower rank at its table; then the current order (stage, round, id). Ties keep the current order.
 */
export function pickNext(rows: readonly PlayerFixtureRow[], list: readonly PlayerMatch[], ranks: ReadonlyMap<string, number>): PlayerMatch | null {
  type Key = [number, number, number, number];
  let best: { key: Key; match: PlayerMatch } | null = null;
  list.forEach((m, index) => {
    const status = NEXT_RANK[m.status];
    if (status === undefined) return;
    const row = rows[index]!;
    const key: Key = status < 2
      ? [status, 0, 0, index]
      : [status, row.tableId === null ? 1 : 0, ranks.get(m.id) ?? Infinity, index];
    if (best === null || compareKeys(key, best.key) < 0) best = { key, match: m };
  });
  return best === null ? null : (best as { match: PlayerMatch }).match;
}

function compareKeys(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < a.length; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

