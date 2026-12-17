import { createFileRoute, redirect } from '@tanstack/react-router';

// Old confirmation links carried the personal token in the address. That route is gone; whatever was
// behind `/register/confirmation/` goes to the registration page and the token is dropped.
export const Route = createFileRoute('/register/confirmation/$')({
  beforeLoad: () => {
    throw redirect({ to: '/register', replace: true });
  },
});
