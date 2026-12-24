import { createFileRoute } from '@tanstack/react-router';
import { WinnersTab } from '@/features/dashboard/tabs';

export const Route = createFileRoute('/t/$tournamentId/_public/winners')({
  component: WinnersTab,
});
