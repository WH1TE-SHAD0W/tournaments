import { createFileRoute } from '@tanstack/react-router';
import { AdminSignIn } from '@/features/admin/AdminSignIn';
import { safeAdminPath } from '@/features/admin/session';

export const Route = createFileRoute('/admin_/sign-in')({
  validateSearch: (search: Record<string, unknown>): { reset?: boolean; ended?: boolean; next?: string } => ({
    reset: search.reset === true ? true : undefined,
    ended: search.ended === true ? true : undefined,
    next: safeAdminPath(search.next) ?? undefined,
  }),
  component: SignInPage,
});

function SignInPage() {
  const { reset, ended, next } = Route.useSearch();
  return <AdminSignIn passwordChanged={reset === true} sessionEnded={ended === true} next={next} />;
}
