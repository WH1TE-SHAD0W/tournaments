import { createFileRoute } from '@tanstack/react-router';
import { SignUp } from '@/features/admin/SignUp';

export const Route = createFileRoute('/admin_/sign-up')({
  component: SignUp,
});
