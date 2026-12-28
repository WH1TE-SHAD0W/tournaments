import { createFileRoute } from '@tanstack/react-router';
import { DetectionsScreen } from '@/features/detection/DetectionsScreen';

export const Route = createFileRoute('/admin/t/$tournamentId/detections')({
  component: DetectionsScreen,
});
