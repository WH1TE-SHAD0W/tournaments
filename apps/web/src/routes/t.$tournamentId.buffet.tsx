import { createFileRoute } from '@tanstack/react-router';
import { BuffetPage } from '@/features/buffet/BuffetPage';

// The buffet page of one tournament (PLT-014 item 1, BUF-004 to BUF-006): the buffet PIN screen without a session,
// the player table with one. Only a buffet session of this tournament opens its data (BUF-007 item 3).
export const Route = createFileRoute('/t/$tournamentId/buffet')({
  component: BuffetRoute,
});

function BuffetRoute() {
  const { tournamentId } = Route.useParams();
  return <BuffetPage tournamentId={tournamentId} />;
}
