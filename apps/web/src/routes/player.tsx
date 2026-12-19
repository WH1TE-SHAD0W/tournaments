import { createFileRoute } from '@tanstack/react-router';
import { LegacyRedirect } from '@/features/tournament-site/LegacyRedirect';

// The old global /player (PLT-014 item 2): to the one active tournament's /t/<id>/player, otherwise the tournament list.
export const Route = createFileRoute('/player')({
  component: () => <LegacyRedirect page="player" />,
});
