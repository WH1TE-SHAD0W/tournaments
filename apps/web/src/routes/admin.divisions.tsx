import { createFileRoute } from '@tanstack/react-router';
import { SectionPlaceholder } from '@/features/admin/console/SectionPlaceholder';

// Replace the placeholder with the section's screen (see ADMIN_SECTIONS in features/admin/console/sections.ts).
export const Route = createFileRoute('/admin/divisions')({
  component: () => <SectionPlaceholder id="divisions" />,
});
