import { createFileRoute } from '@tanstack/react-router';
import { PlayerPlaceholder } from '@/features/registration/PlayerPlaceholder';

export const Route = createFileRoute('/t/$tournamentId/player')({
  validateSearch: (search: Record<string, unknown>): { token?: string } => ({
    token:
      typeof search.token === 'string' && search.token.trim() ? search.token.trim() : undefined,
  }),
  component: PlayerSkeleton,
});

function PlayerSkeleton() {
  const { token: searchToken } = Route.useSearch();
  return <PlayerPlaceholder searchToken={searchToken} />;
}
