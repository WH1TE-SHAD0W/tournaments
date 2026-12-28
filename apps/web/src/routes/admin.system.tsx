import { createFileRoute } from '@tanstack/react-router';
import { SystemScreen } from '@/features/system/SystemScreen';

// ADM-023: the full copy of the database, its import and the list of both; platform admins only.
export const Route = createFileRoute('/admin/system')({
  component: SystemScreen,
});
