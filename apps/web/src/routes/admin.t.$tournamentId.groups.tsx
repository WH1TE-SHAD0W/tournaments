import { createFileRoute } from '@tanstack/react-router';
import { GroupsScreen } from '@/features/groups/GroupsScreen';
import { divisionSearch } from '@/features/playoffs/division-search';

// The admin groups board (DIV-007 AC1): one division at a time, moves and swaps through the server. `?division=`
// opens that division first (the bracket section's "Otvoriť skupiny", #1118).
export const Route = createFileRoute('/admin/t/$tournamentId/groups')({
  validateSearch: divisionSearch,
  component: GroupsRoute,
});

function GroupsRoute() {
  const { division } = Route.useSearch();
  return <GroupsScreen key={division ?? ''} initialDivision={division} />;
}
