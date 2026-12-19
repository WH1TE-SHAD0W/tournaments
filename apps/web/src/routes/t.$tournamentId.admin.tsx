import { Navigate, createFileRoute } from '@tanstack/react-router';

// The admin sign-in of one tournament (PLT-014 items 1 and 5): the tournament's console section. Inside the site's
// gate, so an unknown tournament shows the not-found screen (item 3); the console's guard then sends a signed-out
// visitor to sign-in with this tournament as the page to come back to, and a signed-in admin straight in (DSH-012
// item 3). The console asks for the password; the address is not the lock.
export const Route = createFileRoute('/t/$tournamentId/admin')({
  component: TournamentAdmin,
});

function TournamentAdmin() {
  const { tournamentId } = Route.useParams();
  return <Navigate to="/admin/t/$tournamentId/setup" params={{ tournamentId }} replace />;
}
