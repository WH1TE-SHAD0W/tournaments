import { createFileRoute } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { RegistrationConfirmation } from '@/features/registration/RegistrationConfirmation';
import { getStoredPersonalToken } from '@/lib/personal-link';

export const Route = createFileRoute('/register/confirmation/')({
  component: StoredConfirmationPageRoute,
});

function StoredConfirmationPageRoute() {
  const { t } = useTranslation('confirmation');
  const token = getStoredPersonalToken() ?? undefined;
  const player = {
    id: token,
    name: t('defaultPlayerName'),
    division: t('defaultDivision'),
    group: t('defaultGroup'),
    token,
  };

  return <RegistrationConfirmation player={player} />;
}
