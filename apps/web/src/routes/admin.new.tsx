import { createFileRoute } from '@tanstack/react-router';
import { CreateTournamentScreen } from '@/features/tournaments/CreateTournamentScreen';

// ADM-011 item 2: the form that creates a tournament.
export const Route = createFileRoute('/admin/new')({
  component: CreateTournamentScreen,
});
