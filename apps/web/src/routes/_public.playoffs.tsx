import { createFileRoute } from '@tanstack/react-router';
import { PlayoffsTab } from '@/features/dashboard/tabs';

export const Route = createFileRoute('/_public/playoffs')({
  component: PlayoffsTab,
});
