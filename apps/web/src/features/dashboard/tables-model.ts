import type { LiveScore } from '@/lib/live';
import type { PublicTableSnapshot } from './public-api';
import { marksOf, type PlayerMarksView } from './player-marks';

/** The match in play on a table: names, sets won, the set in play (1-based) and its points. Pure, no text. */
export interface TableCurrentView {
  matchId: string;
  playerA: string | null;
  playerB: string | null;
  setsA: number;
  setsB: number;
  pointsA: number;
  pointsB: number;
  setNumber: number;
  /** DSH-002 item 2: each player's cards and used timeout, from the read (a card or timeout sends a table refresh). */
  marksA: PlayerMarksView;
  marksB: PlayerMarksView;
  /**
   * DSH-002 item 3 (#1086): the timeout that runs, if any: whose it is and when it ends (server time). The live score's
   * end wins over the read's when it is for this match; the side comes from the read (a timeout sends a table refresh).
   * Null when no timeout is set or the read names no player (an older server).
   */
  timeout: { side: 'A' | 'B'; endsAt: string } | null;
}

/** The next match of the table's own queue (the first row the server lists, never the match in play). */
export interface TableNextView {
  playerA: string | null;
  playerB: string | null;
  called: boolean;
}

/** What one table card shows (DSH-002 AC1). */
export interface TableCardView {
  id: string;
  label: string;
  status: PublicTableSnapshot['status'];
  current: TableCurrentView | null;
  next: TableNextView | null;
}

/**
 * One table card from its public snapshot. The live score of the match in play (`liveScore`, from the score feed of
 * the table's channel) replaces the snapshot's sets and points when it is for that same match: the feed is newer
 * than the list read, and a reload brings the rest. The status is the table's own (free, in play, out of service).
 */
export function tableCardView(table: PublicTableSnapshot, liveScore: LiveScore | undefined): TableCardView {
  const playing = table.current;
  let current: TableCurrentView | null = null;
  if (playing) {
    const live = liveScore !== undefined && liveScore.match === playing.matchId ? liveScore : null;
    const sets = live ? live.sets : playing.sets;
    const points = live ? live.points : playing.points;
    const setIndex = live ? live.setIndex : playing.setIndex;
    current = {
      matchId: playing.matchId,
      playerA: playing.playerA,
      playerB: playing.playerB,
      setsA: sets[0],
      setsB: sets[1],
      pointsA: points[0],
      pointsB: points[1],
      setNumber: setIndex + 1,
      marksA: marksOf(playing, 'A'),
      marksB: marksOf(playing, 'B'),
      timeout: timeoutOf(playing, live),
    };
  }
  const first = table.queue[0];
  const next: TableNextView | null = first
    ? { playerA: first.playerA, playerB: first.playerB, called: first.called }
    : null;
  return { id: table.id, label: table.label, status: table.status, current, next };
}

/** DSH-002 item 3: the running timeout of the match in play, from the read and the live score (see `TableCurrentView`). */
function timeoutOf(
  playing: NonNullable<PublicTableSnapshot['current']>,
  live: LiveScore | null,
): TableCurrentView['timeout'] {
  const endsAt = live ? live.timeoutEndsAt : playing.timeoutEndsAt;
  const side = playing.timeoutPlayer;
  if (!endsAt || (side !== 'A' && side !== 'B')) return null;
  return { side, endsAt };
}
