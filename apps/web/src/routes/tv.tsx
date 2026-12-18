import { createFileRoute } from '@tanstack/react-router';
import { TvScreen } from '@/features/tv/TvScreen';

export const Route = createFileRoute('/tv')({
  component: () => <TvScreen />,
});
