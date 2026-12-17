import { createFileRoute, redirect } from '@tanstack/react-router';

// /admin opens the first section, as the prototype opens on "setup".
export const Route = createFileRoute('/admin/')({
  beforeLoad: () => {
    throw redirect({ to: '/admin/setup', replace: true });
  },
});
