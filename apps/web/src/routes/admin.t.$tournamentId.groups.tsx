import { createFileRoute } from '@tanstack/react-router';
import { GroupsScreen } from '@/features/groups/GroupsScreen';

// The admin groups board (DIV-007 AC1): one division at a time, moves and swaps through the server.
export const Route = createFileRoute('/admin/t/$tournamentId/groups')({
  component: GroupsScreen,
});
