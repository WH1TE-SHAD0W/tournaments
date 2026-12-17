import { createFileRoute } from '@tanstack/react-router';
import { ResetPassword } from '@/features/admin/ResetPassword';

export const Route = createFileRoute('/admin_/reset-password')({
  // The link's query is read by the screen itself, once; the router keeps nothing.
  validateSearch: (): Record<string, never> => ({}),
  component: ResetPassword,
});
