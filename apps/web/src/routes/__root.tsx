import { Outlet, createRootRoute } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useEffect } from 'react';

function RootComponent() {
  const { t } = useTranslation();

  useEffect(() => {
    document.title = t('app.title');
    const descMeta = document.querySelector('meta[name="description"]');
    if (descMeta) {
      descMeta.setAttribute('content', t('app.description'));
    }
  }, [t]);

  return <Outlet />;
}

export const Route = createRootRoute({
  component: RootComponent,
});
