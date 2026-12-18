import { createFileRoute } from '@tanstack/react-router';
import { SectionPlaceholder } from '@/features/admin/console/SectionPlaceholder';

// Replace the placeholder with the section's screen (see TOURNAMENT_SECTIONS in features/admin/console/sections.ts).
export const Route = createFileRoute('/admin/t/$tournamentId/issues')({
  component: () => <SectionPlaceholder id="issues" />,
});
