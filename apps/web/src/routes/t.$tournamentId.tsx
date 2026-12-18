import { Outlet, createFileRoute } from '@tanstack/react-router';
import { TournamentGate } from '@/features/tournament-site/TournamentGate';

/**
 * One tournament's site (DSH-001 item 4): the public tabs, TV, registration, the personal link and the referee pages
 * under `/t/<id>/…`. The pages call that tournament's endpoints (`lib/tournament-path.ts`); an unknown or deleted id
 * shows the not-found screen (DSH-010).
 */
export const Route = createFileRoute('/t/$tournamentId')({
  component: TournamentSite,
});

function TournamentSite() {
  const { tournamentId } = Route.useParams();
  // key: another tournament is a new site, with none of the last one's state.
  return (
    <TournamentGate key={tournamentId} tournamentId={tournamentId}>
      <Outlet />
    </TournamentGate>
  );
}
