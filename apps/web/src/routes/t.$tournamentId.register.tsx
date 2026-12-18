import { Outlet, createFileRoute } from '@tanstack/react-router';

export const Route = createFileRoute('/t/$tournamentId/register')({
  component: RegisterLayout,
});

function RegisterLayout() {
  return <Outlet />;
}
