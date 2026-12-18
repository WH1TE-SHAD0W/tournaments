import { createFileRoute } from '@tanstack/react-router';
import { TournamentActionScreen } from '@/features/tournaments/TournamentActionScreen';

// ADM-012 item 3: the confirmation screen of the action "unarchive", naming the chosen tournament.
export const Route = createFileRoute('/admin/t/$tournamentId/unarchive')({
  component: Confirm,
});

function Confirm() {
  const { tournamentId } = Route.useParams();
  return <TournamentActionScreen tournamentId={tournamentId} action="unarchive" />;
}
