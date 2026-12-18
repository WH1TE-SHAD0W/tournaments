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
    };
  }
  const first = table.queue[0];
  const next: TableNextView | null = first
    ? { playerA: first.playerA, playerB: first.playerB, called: first.called }
    : null;
  return { id: table.id, label: table.label, status: table.status, current, next };
}
