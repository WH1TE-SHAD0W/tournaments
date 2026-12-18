import type { LiveScore } from '@/lib/live';
import type { PublicFixture } from './public-api';

/** What one match row shows, from the public fixture and, for a match in play, its live score. Pure, no text. */
export interface MatchRowView {
  kind: 'live' | 'upcoming' | 'final' | 'cancelled';
  scoresA: number[];
  scoresB: number[];
  /** Index of the set in play in `scoresA`/`scoresB`, or -1. */
  current: number;
  /** The set in play, 1-based, for "SET n"; null when no match is in play. */
  setNumber: number | null;
  winner: 'A' | 'B' | null;
}

const FINAL = new Set(['completed', 'walkover', 'retired']);

export function matchRowView(match: PublicFixture, live: LiveScore | undefined): MatchRowView {
  const scoresA = match.sets.map((s) => s.pointsA);
  const scoresB = match.sets.map((s) => s.pointsB);
  const winner =
    match.winnerId && match.playerA?.id === match.winnerId
      ? 'A'
      : match.winnerId && match.playerB?.id === match.winnerId
        ? 'B'
        : null;
  if (match.status === 'in_play') {
    // The finished sets come from the server; the points of the set in play from the live feed (finished sets only
    // are stored, ADR 0006). A live score of an older set than the list knows is not shown.
    let current = -1;
    if (live && live.match === match.id && live.setIndex >= scoresA.length) {
      scoresA.push(live.points[0]);
      scoresB.push(live.points[1]);
      current = scoresA.length - 1;
    }
    return { kind: 'live', scoresA, scoresB, current, setNumber: match.sets.length + 1, winner: null };
  }
  if (FINAL.has(match.status)) return { kind: 'final', scoresA, scoresB, current: -1, setNumber: null, winner };
  if (match.status === 'cancelled') return { kind: 'cancelled', scoresA, scoresB, current: -1, setNumber: null, winner: null };
  return { kind: 'upcoming', scoresA, scoresB, current: -1, setNumber: null, winner: null };
}
