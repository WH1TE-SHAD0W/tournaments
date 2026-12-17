import { createFileRoute } from '@tanstack/react-router';
import { PublicShell } from '@/features/dashboard/PublicShell';

export const Route = createFileRoute('/_public')({
  component: PublicShell,
});
