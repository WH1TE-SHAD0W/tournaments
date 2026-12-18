import { createFileRoute } from '@tanstack/react-router';
import { DivisionsScreen } from '@/features/divisions/DivisionsScreen';

// The divisions section (DIV-003 AC1): create, rename, split and merge until a division's groups lock.
export const Route = createFileRoute('/admin/t/$tournamentId/divisions')({
  component: DivisionsScreen,
});
