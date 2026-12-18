import { createFileRoute } from '@tanstack/react-router';
import { ScoringScreen } from '../features/referee/ScoringScreen';

export const Route = createFileRoute('/t/$tournamentId/referee/match/$id')({
  component: MatchRoute,
});

function MatchRoute() {
  const { id } = Route.useParams();
  // key: another match is a new screen, with its own state and queue (the route can keep this component mounted).
  return <ScoringScreen key={id} matchId={id} />;
}
