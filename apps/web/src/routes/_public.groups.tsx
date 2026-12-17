import { createFileRoute } from '@tanstack/react-router';
import { GroupsTab } from '@/features/dashboard/tabs';

export const Route = createFileRoute('/_public/groups')({
  component: GroupsTab,
});
