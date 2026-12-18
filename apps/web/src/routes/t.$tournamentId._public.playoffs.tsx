import { createFileRoute } from '@tanstack/react-router';
import { PlayoffsTab } from '@/features/dashboard/tabs';

export const Route = createFileRoute('/t/$tournamentId/_public/playoffs')({
  component: PlayoffsTab,
});
