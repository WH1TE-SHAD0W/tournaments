import { setsNeededToWin } from '@tournaments/rules';
import type { LiveScore } from '@/lib/live';
import { panelOrder } from '../referee/sides';
import { tvSetColumns, type Side } from './scoreboard';
import type { PublicTable } from './tv-api';
import { timeoutLeftMs } from './tv-clock';

/** What a table's card shows, shared by the TV's two looks (DSH-007 items 2 and 18): each draws the same facts. */

type Current = NonNullable<PublicTable['current']>;

/** The table's queue in order: the called match, which is a free table's own card, and the games after it. */
export function tvTableQueue(table: PublicTable) {
  const queue = [...table.queue].sort((a, b) => a.position - b.position);
  const called = !table.current && table.status !== 'out_of_service' && queue[0]?.called ? queue[0] : null;
  return { called, next: called ? queue.slice(1) : queue };
}

/** ms from an ISO stamp to `to`, or null when the stamp is missing or unreadable. */
function sinceStamp(stamp: string | null, to: number): number | null {
  if (!stamp) return null;
  const start = Date.parse(stamp);
  return Number.isNaN(start) ? null : to - start;
}

/** The match on the table at `now` (server time). The live score wins over the read when it is for the same match. */
export function tvMatchModel(current: Current, live: LiveScore | undefined, now: number | undefined) {
  const score = live && live.match === current.matchId ? live : current;
  // SCO-015 AC6: the rows follow the sides of the set in play, the referee's left player first, as on the scoring screen;
  // the ends change after each set and at 5 points in the deciding set. A read without a side (an older server) keeps
  // player A first.
  const leftIsB = panelOrder(current.startLeft, score.setIndex + 1, { bestOf: current.bestOf, points: score.points })[0] === 'B';
  const sides: [Side, Side] = leftIsB ? ['B', 'A'] : ['A', 'B'];
  const format = (current.bestOf === 3 || current.bestOf === 5 || current.bestOf === 7 ? current.bestOf : null) as 3 | 5 | 7 | null;
  const finished = format !== null && Math.max(score.sets[0] ?? 0, score.sets[1] ?? 0) >= setsNeededToWin(format);
  const timeoutLeft = finished ? null : timeoutLeftMs(score.timeoutEndsAt, now);
  // DSH-007 item 2 (#1308): the set columns, the finished sets from the read (none from an older server) and the set in
  // play last; once over, the sets played only. The serve dot follows the live score's server, gone once over.
  const columns = tvSetColumns({ games: current.games, sets: score.sets, points: score.points, setIndex: score.setIndex, finished });
  const serving: Side | null = finished ? null : (score.server ?? null);
  // The running times (SCO-014 item 2): only while the match runs and the screen has a clock. A live score already in
  // a later set than the read means the read's set stamp is an earlier set's, so it shows a dash until the re-read.
  const running = !finished && now !== undefined;
  const setStamp = score.setIndex === current.setIndex ? (current.setStartedAt ?? null) : null;
  const setElapsed = running ? sinceStamp(setStamp, now) : null;
  const matchElapsed = running ? sinceStamp(current.matchStartedAt ?? null, now) : null;
  // DSH-007 item 2 (#1086): whose timeout runs. A read without it (an older server) keeps the countdown row in the card.
  const timeoutSide: Side | null = timeoutLeft !== null && (current.timeoutPlayer === 'A' || current.timeoutPlayer === 'B') ? current.timeoutPlayer : null;
  return { score, sides, format, finished, columns, serving, running, setElapsed, matchElapsed, timeoutLeft, timeoutSide };
}
