import { createFileRoute } from '@tanstack/react-router';
import { SetupScreen } from '@/features/setup/SetupScreen';

// The setup section (ADM-002 AC1): the tournament's name, venue and date.
export const Route = createFileRoute('/admin/t/$tournamentId/setup')({
  component: SetupScreen,
});
