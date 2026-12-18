import { createFileRoute } from '@tanstack/react-router';
import { PublicShell } from '@/features/dashboard/PublicShell';

export const Route = createFileRoute('/t/$tournamentId/_public')({
  component: PublicShell,
});
