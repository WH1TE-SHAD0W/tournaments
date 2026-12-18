import { createFileRoute } from '@tanstack/react-router';
import { TournamentListPage } from '@/features/start/TournamentListPage';

/** `/turnaje`: the public tournament list (DSH-009), no login. */
export const Route = createFileRoute('/turnaje')({
  component: TournamentListPage,
});
