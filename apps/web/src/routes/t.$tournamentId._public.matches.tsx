import { createFileRoute } from '@tanstack/react-router';
import { MatchesTab } from '@/features/dashboard/tabs';

export const Route = createFileRoute('/t/$tournamentId/_public/matches')({
  component: MatchesTab,
});
