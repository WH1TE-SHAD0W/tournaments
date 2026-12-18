import { createFileRoute } from '@tanstack/react-router';
import { GroupsTab } from '@/features/dashboard/tabs';

export const Route = createFileRoute('/t/$tournamentId/_public/groups')({
  component: GroupsTab,
});
