import { createFileRoute } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { RegistrationConfirmation } from '@/features/registration/RegistrationConfirmation';
import { getHandedOverPublicName, getHandedOverRegistrationStatus } from '@/lib/registration-handover';
import { getHandedOverPersonalToken, getStoredPersonalToken } from '@/lib/personal-link';

export const Route = createFileRoute('/t/$tournamentId/register/confirmation/')({
  component: StoredConfirmationPageRoute,
});

function StoredConfirmationPageRoute() {
  const { t } = useTranslation('confirmation');
  // The token of the registration just made comes first; the stored one only serves a reload.
  const token = getHandedOverPersonalToken() ?? getStoredPersonalToken() ?? undefined;
  const player = {
    id: token,
    name: t('defaultPlayerName'),
    division: t('defaultDivision'),
    group: t('defaultGroup'),
    token,
    status: getHandedOverRegistrationStatus(),
    publicName: getHandedOverPublicName(),
  };

  return <RegistrationConfirmation player={player} />;
}
