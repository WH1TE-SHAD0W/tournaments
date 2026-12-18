import type { QueryClient } from '@tanstack/react-query';

/** Cached admin answers that are not about one tournament: the session, the account and the tournament list. */
const KEPT = new Set(['session', 'user', 'platform-admin', 'tournaments']);

/**
 * Drops every cached admin answer about a tournament (ADM-011 item 3). The section screens' cache keys do not name
 * the tournament (its id is in the address, console-scope.ts), so when another tournament is chosen nothing of the
 * previous one may be shown, not even for a moment.
 */
export function dropTournamentAnswers(queryClient: QueryClient): void {
  queryClient.removeQueries({
    predicate: (query) => query.queryKey[0] === 'admin' && !KEPT.has(String(query.queryKey[1] ?? '')),
  });
}
