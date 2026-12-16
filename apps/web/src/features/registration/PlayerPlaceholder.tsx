import { useEffect } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useStoredPersonalLink } from '@/lib/personal-link';

/**
 * Placeholder view for `/player` that reads any stored personal link from `localStorage`
 * and resolves the URL query parameter when `?token=` is not explicitly provided.
 */
export function PlayerPlaceholder({ searchToken }: { searchToken?: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { token: storedToken } = useStoredPersonalLink();

  useEffect(() => {
    if (!searchToken && storedToken) {
      void navigate({
        to: '/player',
        search: { token: storedToken },
        replace: true,
      });
    }
  }, [navigate, searchToken, storedToken]);

  return (
    <div className="p-6 text-foreground">
      <h1 className="text-2xl font-bold">{t('routes.player.title')}</h1>
      <p className="text-muted-foreground mt-2">{t('routes.player.loading')}</p>
    </div>
  );
}
