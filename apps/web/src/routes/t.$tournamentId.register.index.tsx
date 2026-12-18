import { createFileRoute } from '@tanstack/react-router';
import { PlayerRegistration } from '@/features/registration/PlayerRegistration';

export const Route = createFileRoute('/t/$tournamentId/register/')({
  component: RegisterPage,
});

function RegisterPage() {
  return <PlayerRegistration />;
}
