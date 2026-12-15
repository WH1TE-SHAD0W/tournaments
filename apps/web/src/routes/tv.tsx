import { createFileRoute } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';

export const Route = createFileRoute('/tv')({
  component: TvSkeleton,
});

function TvSkeleton() {
  const { t } = useTranslation();
  return (
    <div className="p-6 text-foreground">
      <h1 className="text-2xl font-bold">{t('routes.tv.title')}</h1>
      <p className="text-muted-foreground mt-2">{t('routes.tv.loading')}</p>
    </div>
  );
}
