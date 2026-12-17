import { createFileRoute } from '@tanstack/react-router';
import { ForgotPassword } from '@/features/admin/ForgotPassword';

export const Route = createFileRoute('/admin_/forgot-password')({
  component: ForgotPassword,
});
