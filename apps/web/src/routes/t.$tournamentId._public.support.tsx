import { createFileRoute } from '@tanstack/react-router';
import { SupportTab } from '@/features/support/SupportTab';

export const Route = createFileRoute('/t/$tournamentId/_public/support')({
  component: SupportTab,
});
