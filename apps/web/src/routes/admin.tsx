import { Outlet, createFileRoute } from '@tanstack/react-router';
import { AdminGuard } from '@/features/admin/AdminGuard';

// Layout of the whole /admin tree: every screen under it passes the session check first.
// The sign-in, reset and verification screens are `admin_.*` routes and sit outside it.
export const Route = createFileRoute('/admin')({
  component: AdminLayout,
});

function AdminLayout() {
  return (
    <AdminGuard>
      <Outlet />
    </AdminGuard>
  );
}
