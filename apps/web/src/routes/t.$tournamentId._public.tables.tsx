import { createFileRoute } from '@tanstack/react-router';
import { TablesTab } from '@/features/dashboard/tabs';

export const Route = createFileRoute('/t/$tournamentId/_public/tables')({
  component: TablesTab,
});
