import { createFileRoute } from '@tanstack/react-router';
import { VerifyEmail } from '@/features/admin/VerifyEmail';

/**
 * Where a sign-up's verification link ends (ADM-009 item 1, `SIGN_UP_VERIFIED_PATH`). The server accepts only a path as the
 * sign-up's callback, so reaching this page without `?error=` is the sign that the email is verified.
 */
export const Route = createFileRoute('/admin_/email-verified')({
  validateSearch: (search: Record<string, unknown>): { error?: string } => ({
    error: search.error === undefined || search.error === '' ? undefined : String(search.error),
  }),
  component: EmailVerifiedPage,
});

function EmailVerifiedPage() {
  const { error } = Route.useSearch();
  return <VerifyEmail error={error} verified={error === undefined} />;
}
