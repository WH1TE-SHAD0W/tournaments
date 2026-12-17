import { createFileRoute } from '@tanstack/react-router';
import { AdminSignIn } from '@/features/admin/AdminSignIn';

export const Route = createFileRoute('/admin_/sign-in')({
  component: AdminSignIn,
});
