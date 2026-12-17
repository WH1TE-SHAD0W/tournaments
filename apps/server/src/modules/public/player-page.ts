import { asc, eq } from 'drizzle-orm';
import type { Db } from '../../lib/db.js';
import { findPlayerByPersonalToken } from '../registration/service.js';
import { groups, groupMemberships } from '../divisions/group-schema.js';
import { getPublicStandings } from './standings.js';
import { getPlayerFixtures } from './matches.js';
import type { PlayerMatch, PublicFixture, PublicPlayerPage } from './schemas.js';

/** Rank for the "next match" pick: a match in play first, then the one called, then the next scheduled. */
const NEXT_RANK: Record<string, number> = { in_play: 0, called: 1, scheduled: 2 };

/**
 * One player's page (REG-003 item 3, DSH-006, TAB-005), found by the hash of the personal-link token. Null when
 * no record has that token (unknown, malformed, deleted or merged away: all one answer, PRV-004 / REG-004).
 * Read in one repeatable-read transaction: the lookup, the membership, the division and its standings (the
 * same `getPublicStandings` code the dashboard uses), and the player's matches. Names and results only.
 */
export async function getPublicPlayerPage(db: Db, token: string): Promise<PublicPlayerPage | null> {
  return db.transaction(
    async (tx) => {
      const scope = tx as unknown as Db;
      const player = await findPlayerByPersonalToken(scope, token);
      if (!player) return null;

      const [membership] = await scope
        .select({ groupId: groupMemberships.groupId, groupName: groups.name, locked: groups.locked })
        .from(groupMemberships)
        .innerJoin(groups, eq(groupMemberships.groupId, groups.id))
        .where(eq(groupMemberships.playerId, player.id))
        .orderBy(asc(groups.name), asc(groups.id))
        .limit(1);

      // A player without a division has no standings; the standings call returns the division and its groups.
      const standings = player.divisionId ? await getPublicStandings(scope, { divisionId: player.divisionId }) : null;
      const division = standings?.divisions[0] ?? null;

      // A group the admin has not locked stays hidden, as on the dashboard (DSH-004).
      const shownGroup = membership?.locked
        ? division?.groups.find((g) => g.id === membership.groupId) ?? null
        : null;
      const ownRow = shownGroup?.standings.find((row) => row.playerId === player.id) ?? null;

      const fixtures = await getPlayerFixtures(scope, player.id);
      const list = fixtures.map((f) => toPlayerMatch(f, player.id));
      const nextMatch = pickNext(list);
      const calledMatch = list.find((m) => m.status === 'called') ?? null;

      return {
        player: { name: player.name, withdrawn: player.status === 'withdrawn' },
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
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}

/**
 * A fixture from the player's side. A cancelled match has no sets, result or winner; a walkover keeps the sets
 * `buildFixture` counts (RUL-014). A player missing from a slot (a bye, a playoff not yet known) has no opponent.
 */
export function toPlayerMatch(f: PublicFixture, me: string): PlayerMatch {
  const iAmA = f.playerA?.id === me;
  const opponent = iAmA ? f.playerB : f.playerA;
  if (f.status === 'cancelled') {
    return {
      id: f.id, stage: f.stage, round: f.round, status: f.status, called: false, opponent, tableLabel: f.tableLabel,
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
    sets: f.sets.map((s) => (iAmA ? { mine: s.pointsA, theirs: s.pointsB } : { mine: s.pointsB, theirs: s.pointsA })),
    setsWon: iAmA ? f.setsWonA : f.setsWonB,
    setsLost: iAmA ? f.setsWonB : f.setsWonA,
    winner: f.winnerId === null ? null : f.winnerId === me ? 'me' : 'opponent',
  };
}

/** The first unfinished match of the player (in play, then called, then scheduled), in list order. */
function pickNext(list: readonly PlayerMatch[]): PlayerMatch | null {
  let best: PlayerMatch | null = null;
  for (const m of list) {
    const rank = NEXT_RANK[m.status];
    if (rank === undefined) continue;
    if (best === null || rank < (NEXT_RANK[best.status] ?? 99)) best = m;
  }
  return best;
}

