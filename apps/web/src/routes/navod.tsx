import { createFileRoute } from '@tanstack/react-router';
import { GuidePage } from '@/features/start/GuidePage';

/** `/navod`: the "How to use it" page for the whole site (DSH-011), no login, no data. */
export const Route = createFileRoute('/navod')({
  component: GuidePage,
});
