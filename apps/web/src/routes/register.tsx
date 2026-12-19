import { createFileRoute } from '@tanstack/react-router';
import { LegacyRedirect } from '@/features/tournament-site/LegacyRedirect';

// The old global /register (PLT-014 item 2): to the one active tournament's /t/<id>/register, otherwise the tournament list.
export const Route = createFileRoute('/register')({
  component: () => <LegacyRedirect page="register" />,
});
