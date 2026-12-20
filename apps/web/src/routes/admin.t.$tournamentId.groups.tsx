import { createFileRoute } from '@tanstack/react-router';
import { GroupsScreen } from '@/features/groups/GroupsScreen';
import { groupsSearch } from '@/features/groups/division-toggles';

// The admin groups page (DIV-013): the division toggles' state is the URL query `?divisions=<id>,<id>` (DIV-013
// Default), so a reload or a shared link keeps it; `?division=<id>` from older links (#1118) opens that one division.
export const Route = createFileRoute('/admin/t/$tournamentId/groups')({
  validateSearch: groupsSearch,
  component: GroupsRoute,
});

function GroupsRoute() {
  const { divisions } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <GroupsScreen
      selected={divisions ? divisions.split(',') : undefined}
      onSelectedChange={(ids) => void navigate({ search: { divisions: ids.join(',') }, replace: true })}
    />
  );
}
