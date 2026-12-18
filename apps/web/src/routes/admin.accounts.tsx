import { createFileRoute } from '@tanstack/react-router';
import { AccountsScreen } from '@/features/accounts/AccountsScreen';

// ADM-010 items 2 to 4: the platform admin's list of organiser accounts waiting for approval.
export const Route = createFileRoute('/admin/accounts')({
  component: AccountsScreen,
});
