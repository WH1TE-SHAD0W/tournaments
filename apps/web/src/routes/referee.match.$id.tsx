import { createFileRoute } from '@tanstack/react-router';
import { MatchPlaceholder } from '../features/referee/MatchPlaceholder';

export const Route = createFileRoute('/referee/match/$id')({
  component: MatchRoute,
});

function MatchRoute() {
  const { id } = Route.useParams();
  return <MatchPlaceholder matchId={id} />;
}
