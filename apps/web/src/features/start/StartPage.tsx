import { Link } from '@tanstack/react-router';
import { ArrowRight, BookOpen, LogIn, QrCode, Radio, Table2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { StartShell } from './StartShell';

const POINTS = [
  { key: 'register', icon: QrCode },
  { key: 'score', icon: Table2 },
  { key: 'live', icon: Radio },
] as const;

/**
 * `/` (DSH-008): a static page that says what the app is, with no login and no tournament data; it
 * links to `/turnaje` and to `/navod` (DSH-011 item 3), and has a "For organisers" button to `/admin/sign-in`. No v0 design exists for
 * it, so it is composed from the public site's parts (ADR 0015): the top bar, the event strip and the
 * dashboard panel.
 */
export function StartPage() {
  const { t } = useTranslation('start');
  return (
    <StartShell>
      <section className="event-strip">
        <div className="event-strip-inner start-hero">
          <div>
            <p className="start-eyebrow">{t('home.eyebrow')}</p>
            <h1>{t('home.title')}</h1>
            <p className="start-lead">{t('home.lead')}</p>
          </div>
          <div className="start-actions">
            <Link className="start-primary" to="/turnaje">
              {t('home.tournaments')}
              <ArrowRight aria-hidden="true" />
            </Link>
            <Link className="outline-action" to="/navod">
              <BookOpen aria-hidden="true" />
              {t('home.guide')}
            </Link>
            <Link className="outline-action" to="/admin/sign-in">
              <LogIn aria-hidden="true" />
              {t('home.organisers')}
            </Link>
          </div>
        </div>
      </section>
      <div className="content-wrap">
        <section className="dashboard-panel start-panel" aria-label={t('home.points.label')}>
          <ul className="start-points">
            {POINTS.map(({ key, icon: Icon }) => (
              <li key={key}>
                <span className="start-point-icon" aria-hidden="true"><Icon /></span>
                <span>{t(`home.points.${key}`)}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </StartShell>
  );
}
