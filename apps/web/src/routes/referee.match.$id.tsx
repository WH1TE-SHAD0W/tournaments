import { createFileRoute } from '@tanstack/react-router';
import { ScoringScreen } from '../features/referee/ScoringScreen';

export const Route = createFileRoute('/referee/match/$id')({
  component: MatchRoute,
});

function MatchRoute() {
  const { id } = Route.useParams();
  return <ScoringScreen matchId={id} />;
}
