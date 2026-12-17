import { createFileRoute } from '@tanstack/react-router';
import { AdminGuard } from '@/features/admin/AdminGuard';
import { AdminConsole } from '@/features/admin/console/AdminConsole';

// Layout of the whole /admin tree: every screen under it passes the session check first, then sits in the console frame.
// The sign-in, reset and verification screens are `admin_.*` routes and sit outside it.
export const Route = createFileRoute('/admin')({
  component: AdminLayout,
});

function AdminLayout() {
  return (
    <AdminGuard>
      <AdminConsole />
    </AdminGuard>
  );
}
