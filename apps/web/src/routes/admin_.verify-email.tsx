import { createFileRoute } from '@tanstack/react-router';
import { VerifyEmail } from '@/features/admin/VerifyEmail';

export const Route = createFileRoute('/admin_/verify-email')({
  validateSearch: (search: Record<string, unknown>): { error?: string; verified?: boolean } => ({
    // Any value counts as an error, even one the router parsed as a number or boolean.
    error: search.error === undefined || search.error === '' ? undefined : String(search.error),
    verified: search.verified === true ? true : undefined,
  }),
  component: VerifyEmailPage,
});

function VerifyEmailPage() {
  const { error, verified } = Route.useSearch();
  return <VerifyEmail error={error} verified={verified} />;
}
