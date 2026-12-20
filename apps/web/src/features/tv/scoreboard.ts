import type { PublicTable } from './tv-api';

/** A player's side in the match (the public snapshot's `A` / `B`). */
export type Side = 'A' | 'B';

type Games = NonNullable<PublicTable['current']>['games'];

/**
 * One points column of the TV card's scoreboard (DSH-007 item 2, #1308): a set's number (1-based), each side's points
 * in it (null when the read has no row for it yet), who won it (null while it is in play or unknown), and whether it is
 * the set in play, the last column, drawn bigger and highlighted.
 */
export interface TvSetColumn {
  index: number;
  points: readonly [number | null, number | null];
  winner: Side | null;
  inPlay: boolean;
}

function winnerOf(a: number, b: number): Side | null {
  return a > b ? 'A' : b > a ? 'B' : null;
}

/**
 * DSH-007 item 2 (#1308): the scoreboard's set columns, in set order: one per finished set plus the set in play, the
 * last. Once the match is over, only the sets played (as many as the sets won together), none in play. The finished
 * sets come from the read's `games`; a live score already past the read (a set ended since) shows that set with no
 * points until the table is read again, except the match's last set, whose points are the live score's own.
 * `setIndex` is 0-based, as on the live score; `points` are the set in play's (or, once over, the last set's).
 */
export function tvSetColumns({
  games,
  sets,
  points,
  setIndex,
  finished,
}: {
  games: Games | null | undefined;
  sets: readonly number[];
  points: readonly number[];
  setIndex: number;
  finished: boolean;
}): TvSetColumn[] {
  const [setsA = 0, setsB = 0] = sets;
  const [pointsA = 0, pointsB = 0] = points;
  const byIndex = new Map((games ?? []).map((g) => [g.index, g]));
  const live = Math.max(setIndex, 0) + 1;
  const count = finished ? Math.max(setsA + setsB, 1) : live;
  const columns: TvSetColumn[] = [];
  for (let index = 1; index <= count; index += 1) {
    if (!finished && index === live) {
      columns.push({ index, points: [pointsA, pointsB], winner: null, inPlay: true });
      continue;
    }
    const game = byIndex.get(index);
    if (game) {
      columns.push({ index, points: [game.pointsA, game.pointsB], winner: winnerOf(game.pointsA, game.pointsB), inPlay: false });
    } else if (finished && index === live) {
      columns.push({ index, points: [pointsA, pointsB], winner: winnerOf(pointsA, pointsB), inPlay: false });
    } else {
      columns.push({ index, points: [null, null], winner: null, inPlay: false });
    }
  }
  return columns;
}
