import { useTranslation } from 'react-i18next';
import { EmptyState } from '../shared';
import type { AdminSectionId } from './sections';

/** What a section shows until its screen is built (the prototype's empty state, with a true text). */
export function SectionPlaceholder({ id }: { id: AdminSectionId }) {
  const { t } = useTranslation('admin');
  return (
    <section aria-label={t(`console.sections.${id}.label`)}>
      <EmptyState title={t('console.placeholder.title')} detail={t('console.placeholder.detail')} />
    </section>
  );
}
