import type { PlayerMatch, PublicPlayerPage } from '../../../../server/src/modules/public/schemas';

/**
 * The player page's view of the server's answer (DSH-006, REG-003 item 3, TAB-005 item 2). Pure functions: no
 * clock, no network, no text. The screen turns these shapes into Slovak with the `player` locale keys, so the
 * wording lives in one place and every state here is testable.
 */

export type PlayerPageData = PublicPlayerPage;
export type PlayerPageMatch = PlayerMatch;

/** Why there is no group position to show. `placed` is the only state with a rank. */
export type GroupView =
  | { kind: 'none' }
  | { kind: 'hidden' }
  | { kind: 'unknown' }
  | { kind: 'tied'; position: number }
  | { kind: 'placed'; position: number };

export function groupView(page: PlayerPageData): GroupView {
  if (page.division === null) return { kind: 'none' };
  if (page.group === null) return { kind: 'hidden' };
  // Before any match is played every row is tied at the same place: that is not a place, so it is "not known yet".
  if (page.group.position === null || page.group.standings.every((row) => row.played === 0)) return { kind: 'unknown' };
  if (page.group.tied) return { kind: 'tied', position: page.group.position };
  return { kind: 'placed', position: page.group.position };
}

/**
 * ADM-019 item 5 and its Default (DSH-006 item 4): whether the player card shows the note "Hráš mimo postupu". It
 * comes from the `ineligible` flag the personal-link endpoint carries for the player's own row (`GET /api/player`),
 * never from the club mark itself, which no public answer sends (PRV-001 item 5). An answer without the flag reads
 * as not ineligible.
 */
export function isIneligible(page: PlayerPageData): boolean {
  // `=== true`, so an answer from a server that does not send the flag yet reads as not ineligible.
  return page.ineligible === true;
}

/**
 * The index of the player's own row in the group table, or -1. Two players with one name who are tied would both
 * match on name and place, so the rows of the player's opponents are skipped first: a round-robin group meets every
 * other member, so only the player's own row is left (DSH-006 AC1).
 */
export function ownRowIndex(page: PlayerPageData): number {
  if (page.group === null || page.group.position === null) return -1;
  const opponents = new Set(page.matches.flatMap((m) => (m.opponent ? [m.opponent.id] : [])));
  const place = page.group.position;
  return page.group.standings.findIndex(
    (row) => !opponents.has(row.playerId) && row.position === place && row.name === page.player.name,
  );
}

/**
 * The round a match shows. Group matches have their round; playoff matches show none until the server names one
 * (the round number is not shown for them), and the decider has none.
 */
export function roundShown(match: PlayerPageMatch): number | null {
  return match.stage === 'group' ? match.round : null;
}

/** Whether an open match of the player has no table yet: the page then asks more often (dealt and called at once). */
export function awaitingTable(page: PlayerPageData): boolean {
  return page.matches.some((m) => (m.status === 'scheduled' || m.status === 'called' || m.status === 'in_play') && m.tableId === null);
}

/** The rank of a match on the page: a match in play, then called, then scheduled, then played, then cancelled. */
const ORDER_RANK: Record<PlayerPageMatch['status'], number> = {
  in_play: 0,
  called: 1,
  scheduled: 2,
  completed: 3,
  walkover: 3,
  retired: 3,
  cancelled: 4,
};

/**
 * The player's matches in the order the page shows them (DSH-006 AC1): live and open matches first, played ones
 * after them, cancelled last. Inside one rank the server's order stays (stage, then round), so the list reads the
 * same on every phone.
 */
export function orderMatches(list: readonly PlayerPageMatch[]): PlayerPageMatch[] {
  return list
    .map((match, index) => ({ match, index }))
    .sort((a, b) => ORDER_RANK[a.match.status] - ORDER_RANK[b.match.status] || a.index - b.index)
    .map((entry) => entry.match);
}

/** The result from the player's side. `null` for a match that has no result yet. */
export type ResultView =
  | { kind: 'won' | 'lost'; setsWon: number; setsLost: number }
  | { kind: 'walkover-for' | 'walkover-against' }
  | { kind: 'retired-for' | 'retired-against' }
  | { kind: 'no-winner' };

export function resultOf(match: PlayerPageMatch): ResultView | null {
  if (match.status !== 'completed' && match.status !== 'walkover' && match.status !== 'retired') return null;
  if (match.winner === null) return { kind: 'no-winner' };
  const mine = match.winner === 'me';
  if (match.status === 'walkover') return { kind: mine ? 'walkover-for' : 'walkover-against' };
  if (match.status === 'retired') return { kind: mine ? 'retired-for' : 'retired-against' };
  if (match.setsWon === null || match.setsLost === null) return { kind: 'no-winner' };
  return { kind: mine ? 'won' : 'lost', setsWon: match.setsWon, setsLost: match.setsLost };
}

/** The set scores from the player's side, as "11:5, 11:7" (points are never shown for a walkover, RUL-014). */
export function setScores(match: PlayerPageMatch): string {
  return match.sets.map((s) => `${s.mine}:${s.theirs}`).join(', ');
}

/**
 * A table label as the page shows it. Admins name tables with a bare name ("1", "A"), which gets the "Stôl" word
 * from the locale; a label that already starts with that word is shown as it is, never "Stôl Stôl 1".
 * Null when there is no table yet.
 */
export function tableDisplay(label: string | null): { text: string; hasWord: boolean } | null {
  if (label === null) return null;
  const trimmed = label.trim();
  if (trimmed === "") return null;
  return { text: trimmed, hasWord: /^stôl\b/iu.test(trimmed) };
}

/** What the banner says while the player's match is called (TAB-005 AC2). Both places may be unknown. */
export type CalledView = {
  matchId: string;
  tableLabel: string | null;
  opponent: string | null;
};

/**
 * The key of one announcement: a call is read out once per match and table, so a called match that moves to another
 * table is announced again, and a second call of another match is too (TAB-005 AC2).
 */
export function calledKey(called: CalledView): string {
  return `${called.matchId}\n${called.tableLabel ?? ''}`;
}

/** Data older than this is said to be possibly old inside the banner (a call that may have changed). */
export const STALE_AFTER_MS = 2 * 60_000;

/** Whether the shown data is old: no good answer for two minutes, or a failed refresh (the caller passes the error). */
export function isStale(updatedAt: number, now: number, failed: boolean): boolean {
  return failed || now - updatedAt > STALE_AFTER_MS;
}

export function calledView(page: PlayerPageData): CalledView | null {
  if (page.called === null) return null;
  return {
    matchId: page.called.matchId,
    tableLabel: page.called.tableLabel,
    opponent: page.called.opponent?.name ?? null,
  };
}

/** Whether the page is about a finished division (DSH-006 AC1; nothing more is to come). */
export function divisionCompleted(page: PlayerPageData): boolean {
  return page.division?.stage === 'completed';
}

/**
 * What the buffet QR holds (BUF-008 item 2): the player's existing id, exactly, and nothing more. No URL, no name,
 * no token. An empty or missing id gives `null`: the card then draws no code (item 4).
 */
export function qrPayloadOf(player: { id?: string | null }): string | null {
  const id = typeof player.id === 'string' ? player.id.trim() : '';
  return id === '' ? null : id;
}
