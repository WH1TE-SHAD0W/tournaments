import type { LiveTableEntry } from '@/lib/live';
import type { BoardMatch, BoardTable } from './board-api';

/** What a table card says (the prototype's NAŽIVO, NASLEDUJE, VOĽNÝ, plus out of service, TAB-001). */
export type CardState = 'playing' | 'queued' | 'free' | 'out';

export function cardState(table: BoardTable): CardState {
  if (table.status === 'out_of_service') return 'out';
  if (table.current) return 'playing';
  if (table.queue.length > 0) return 'queued';
  return 'free';
}

/**
 * The match in play with the newest score: the board's answer, or the live entry's score when the live client
 * holds a newer state of the same match (a score event, LIV-001). Another match in the entry is not merged: its
 * players are not in the event, so the board is read again instead (`needsReload`).
 */
export function liveMatch(table: BoardTable, entry: LiveTableEntry | undefined): BoardMatch | null {
  const current = table.current;
  if (!current || !entry?.score || entry.seq <= table.seq) return current;
  if (entry.score.match !== current.matchId) return current;
  const s = entry.score;
  return {
    ...current,
    sets: [...s.sets],
    points: [...s.points],
    setIndex: s.setIndex,
    server: s.server,
    timeoutEndsAt: s.timeoutEndsAt,
  };
}

const sameScore = (a: LiveTableEntry['score'], b: LiveTableEntry['score']) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * Whether a change of a table's live entry may have changed more than the score, so the board must be read again.
 * A score event moves the sequence number by exactly one and changes the score of the match the board shows; the
 * score is then merged (`liveMatch`). Anything else (a queue, match, table or stage refresh reloads the entry with
 * the same score; a jump means missed events; another match or none) reloads the board.
 */
export function needsReload(
  table: BoardTable,
  previous: LiveTableEntry | undefined,
  next: LiveTableEntry | undefined,
): boolean {
  if (!next || next.seq <= table.seq) return false;
  if (!previous) return next.seq > table.seq + 1 || !scoreBelongs(table, next);
  if (next.seq <= previous.seq) return false;
  if (next.seq !== previous.seq + 1) return true;
  if (sameScore(previous.score, next.score)) return true;
  return !scoreBelongs(table, next);
}

function scoreBelongs(table: BoardTable, entry: LiveTableEntry): boolean {
  return Boolean(entry.score && table.current && entry.score.match === table.current.matchId);
}

/** The queued matches of every table, in board order then queue order, for the queue panel. */
export function queueRows(tables: readonly BoardTable[]) {
  return tables.flatMap((table) =>
    table.queue.map((item) => ({ table, item })),
  );
}
