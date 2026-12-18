import { createFileRoute } from '@tanstack/react-router';
import { BracketPreviewScreen } from '@/features/playoffs/BracketPreviewScreen';

// The admin bracket preview (BRK-002 item 2, BRK-003 item 1, BRK-004): qualifiers and cut line, both modes, confirm.
export const Route = createFileRoute('/admin/t/$tournamentId/bracket')({
  component: BracketPreviewScreen,
});
