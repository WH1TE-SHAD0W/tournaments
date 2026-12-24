import { skipsBracket } from '@tournaments/rules';
import { sql } from 'drizzle-orm';
import type { Db } from '../../lib/db.js';
import type { PublicProgress } from './schemas.js';

type DivisionCounts = {
  present: number;
  /** `null` in the one row of a tournament with no division: its other counts are then meaningless. */
  stage: string | null;
  playing: number;
  entered: number;
  played: number;
  total: number;
  has_playoff: boolean;
  group_count: number;
  grouped: number;
};

/**
 * DSH-016 items 2 to 4: the tournament's progress. One statement, a row per division holding only counts, so no
 * match or player is loaded. The tournament's existence is checked by the route.
 *
 * - Present: active players marked present (ADM-021), with or without a division; only their number (PRV-001 item 7).
 * - Playing: active players of a started division, any stage after `pool` (DIV-012 item 2).
 * - Played: `completed`, `walkover`, `retired`; total: every match but `cancelled` (a bye is never stored).
 * - Playoffs still to come: a started division with no playoff match yet that will have a bracket (DIV-005 item 4).
 *   Before its groups exist, a division plays one group when it is small (DIV-005 item 3).
 */
export async function getPublicProgress(db: Db, tournamentId: string): Promise<PublicProgress> {
  const { rows } = await db.execute<DivisionCounts>(sql`
    select (select count(*)::int from players p where p.tournament_id = t.id and p.status = 'active' and p.arrived_at is not null) as present,
      d.stage,
      (select count(*)::int from players p where p.division_id = d.id and p.status = 'active') as playing,
      (select count(*)::int from players p where p.division_id = d.id and p.status <> 'withdrawn') as entered,
      (select count(*)::int from matches m where m.division_id = d.id and m.status in ('completed', 'walkover', 'retired')) as played,
      (select count(*)::int from matches m where m.division_id = d.id and m.status <> 'cancelled') as total,
      exists (select 1 from matches m where m.division_id = d.id and m.stage = 'playoff') as has_playoff,
      (select count(*)::int from "groups" g where g.division_id = d.id) as group_count,
      (select count(*)::int from group_memberships gm
         join "groups" g on g.id = gm.group_id
         join players p on p.id = gm.player_id
       where g.division_id = d.id and p.status <> 'withdrawn') as grouped
    from tournaments t
      left join divisions d on d.tournament_id = t.id
    where t.id = ${tournamentId}
  `);

  const progress: PublicProgress = { presentPlayers: rows[0]?.present ?? 0, playingPlayers: 0, playedMatches: 0, totalMatches: 0, playoffsPending: false };
  for (const row of rows) {
    if (row.stage === null) continue;
    progress.playedMatches += row.played;
    progress.totalMatches += row.total;
    if (row.stage === 'pool') continue;
    progress.playingPlayers += row.playing;
    if (row.stage === 'completed' || row.has_playoff) continue;
    const skips = row.group_count === 0 ? skipsBracket(1, row.entered) : skipsBracket(row.group_count, row.grouped);
    if (!skips) progress.playoffsPending = true;
  }
  return progress;
}
