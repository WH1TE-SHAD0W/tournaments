import { createFileRoute } from '@tanstack/react-router';
import { AdminSignIn } from '@/features/admin/AdminSignIn';

export const Route = createFileRoute('/admin_/sign-in')({
  validateSearch: (search: Record<string, unknown>): { reset?: boolean } => ({
    reset: search.reset === true ? true : undefined,
  }),
  component: SignInPage,
});

function SignInPage() {
  const { reset } = Route.useSearch();
  return <AdminSignIn passwordChanged={reset === true} />;
}
