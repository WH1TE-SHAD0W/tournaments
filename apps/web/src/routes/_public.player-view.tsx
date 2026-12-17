import { createFileRoute } from '@tanstack/react-router';
import { PlayerViewTab } from '@/features/dashboard/tabs';

export const Route = createFileRoute('/_public/player-view')({
  component: PlayerViewTab,
});
