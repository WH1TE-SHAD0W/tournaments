import { createFileRoute } from '@tanstack/react-router';
import { RegistrationConfirmation } from '@/features/registration/RegistrationConfirmation';

export const Route = createFileRoute('/register/confirmation/$token')({
  component: ConfirmationPageRoute,
  loader: async ({ params }) => {
    return { token: params.token };
  },
});

function ConfirmationPageRoute() {
  const { token } = Route.useLoaderData();
  const player = {
    id: token,
    name: "Hráč",
    division: "Otvorená kategória",
    group: "Žreb",
    token,
  };

  return <RegistrationConfirmation player={player} />;
}
