import { createFileRoute, redirect } from '@tanstack/react-router';

/** `/t/<id>` opens the tournament's Tables tab (DSH-001 item 4, DSH-009 item 2). */
export const Route = createFileRoute('/t/$tournamentId/')({
  beforeLoad: ({ params }) => {
    throw redirect({ to: '/t/$tournamentId/tables', params: { tournamentId: params.tournamentId }, replace: true });
  },
});
