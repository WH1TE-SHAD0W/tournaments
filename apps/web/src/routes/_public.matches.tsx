import { createFileRoute } from '@tanstack/react-router';
import { MatchesTab } from '@/features/dashboard/tabs';

export const Route = createFileRoute('/_public/matches')({
  component: MatchesTab,
});
