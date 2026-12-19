import { createFileRoute } from '@tanstack/react-router';
import { LegacyRedirect } from '@/features/tournament-site/LegacyRedirect';

// The old global /referee (PLT-014 item 2): to the one active tournament's /t/<id>/referee, otherwise the tournament list.
export const Route = createFileRoute('/referee')({
  component: () => <LegacyRedirect page="referee" />,
});
