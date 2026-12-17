import { createFileRoute, redirect } from '@tanstack/react-router';

/** The public site opens on its first tab; `replace` keeps the back button useful. */
export const Route = createFileRoute('/')({
  beforeLoad: () => {
    throw redirect({ to: '/tables', replace: true });
  },
});
