import { createFileRoute, redirect } from '@tanstack/react-router';

// A chosen tournament opens on its first section, as the prototype opens on "setup".
export const Route = createFileRoute('/admin/t/$tournamentId/')({
  beforeLoad: ({ params }) => {
    throw redirect({ to: '/admin/t/$tournamentId/setup', params, replace: true });
  },
});
