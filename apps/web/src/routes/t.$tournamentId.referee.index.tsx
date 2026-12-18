import { createFileRoute } from '@tanstack/react-router';
import { RefereeMatchList } from '../features/referee/MatchList';

export const Route = createFileRoute('/t/$tournamentId/referee/')({
  component: RefereeMatchList,
});
