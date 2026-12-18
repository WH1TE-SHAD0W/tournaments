import { Outlet, createFileRoute } from '@tanstack/react-router';
import { dropTournamentAnswers } from '@/features/tournaments/console-cache';
import { queryClient } from '@/queryClient';

// The chosen tournament (ADM-011 items 3 and 8): its id is in the address only, and every admin request made under
// this route is sent to `/api/admin/t/<id>/…` (lib/console-scope.ts). When another tournament is chosen, the cached
// answers of the previous one are dropped first, so no screen shows them.
let lastChosen: string | undefined;

export const Route = createFileRoute('/admin/t/$tournamentId')({
  beforeLoad: ({ params }) => {
    if (lastChosen !== undefined && lastChosen !== params.tournamentId) dropTournamentAnswers(queryClient);
    lastChosen = params.tournamentId;
  },
  component: Outlet,
});
