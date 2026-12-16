import { createFileRoute } from '@tanstack/react-router';
import { RegistrationConfirmation } from '@/features/registration/RegistrationConfirmation';
import { getStoredPersonalToken } from '@/lib/personal-link';

export const Route = createFileRoute('/register/confirmation/')({
  component: StoredConfirmationPageRoute,
});

function StoredConfirmationPageRoute() {
  const token = getStoredPersonalToken() ?? undefined;
  const player = {
    id: token,
    name: 'Hráč',
    division: 'Otvorená kategória',
    group: 'Žreb',
    token,
  };

  return <RegistrationConfirmation player={player} />;
}
