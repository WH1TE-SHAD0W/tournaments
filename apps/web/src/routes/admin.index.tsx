import { createFileRoute } from '@tanstack/react-router';
import { TournamentsScreen } from '@/features/tournaments/TournamentsScreen';
import type { TournamentAction } from '@/features/tournaments/tournaments-api';

const ACTIONS: readonly string[] = ['archive', 'unarchive', 'delete'];

// ADM-011 item 1: after sign-in the console opens on the list of the account's tournaments. `done` names the action
// just taken on a confirmation screen, so the list can say it; any other value is ignored.
export const Route = createFileRoute('/admin/')({
  validateSearch: (search: Record<string, unknown>): { done?: TournamentAction } => ({
    done: typeof search.done === 'string' && ACTIONS.includes(search.done) ? (search.done as TournamentAction) : undefined,
  }),
  component: AdminIndex,
});

function AdminIndex() {
  const { done } = Route.useSearch();
  return <TournamentsScreen done={done} />;
}
