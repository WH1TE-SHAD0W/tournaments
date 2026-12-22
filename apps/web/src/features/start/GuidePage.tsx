import { Link } from '@tanstack/react-router';
import { ArrowLeft, ClipboardList, Table2, User, Utensils } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { StartShell } from './StartShell';

/** The four walkthroughs in DSH-011 item 2's order, with their anchor and number of steps. */
const GUIDES = [
  { key: 'organiser', id: 'organizator', icon: ClipboardList, steps: 10 },
  { key: 'player', id: 'hrac', icon: User, steps: 7 },
  { key: 'referee', id: 'rozhodca', icon: Table2, steps: 7 },
  { key: 'buffet', id: 'bufet', icon: Utensils, steps: 7 },
] as const;

/**
 * `/navod` (DSH-011): a static page for the whole site that walks the organiser, the player, the referee and the
 * buffet server through the day. No login, no tournament data, no endpoint (the header checks the organiser session,
 * DSH-014), and never a PIN. No v0 design exists for it, so it is composed from
 * the start page's parts (ADR 0015): the start shell, the event strip, the dashboard panel and the points list.
 */
export function GuidePage() {
  const { t } = useTranslation('start');
  return (
    <StartShell>
      <section className="event-strip">
        <div className="event-strip-inner start-hero">
          <div>
            <p className="start-eyebrow">{t('guide.eyebrow')}</p>
            <h1>{t('guide.title')}</h1>
            <p className="start-lead">{t('guide.lead')}</p>
          </div>
          <div className="start-actions">
            <Link className="outline-action" to="/">
              <ArrowLeft aria-hidden="true" />
              {t('guide.back')}
            </Link>
          </div>
        </div>
      </section>
      <div className="content-wrap guide-wrap">
        <nav className="guide-jump" aria-label={t('guide.jump')}>
          {GUIDES.map(({ key, id, icon: Icon }) => (
            <a key={key} className="outline-action" href={`#${id}`}>
              <Icon aria-hidden="true" />
              {t(`guide.${key}.title`)}
            </a>
          ))}
        </nav>
        {GUIDES.map(({ key, id, icon: Icon, steps }) => (
          <section key={key} id={id} className="dashboard-panel start-panel guide-section" aria-labelledby={`${id}-title`}>
            <h2 id={`${id}-title`} className="guide-title">
              <span className="start-point-icon" aria-hidden="true"><Icon /></span>
              {t(`guide.${key}.title`)}
            </h2>
            <ol className="guide-steps">
              {Array.from({ length: steps }, (_, i) => (
                <li key={i}>
                  <span className="guide-step-number" aria-hidden="true">{i + 1}</span>
                  <span>{t(`guide.${key}.steps.${i + 1}` as `guide.organiser.steps.1`)}</span>
                </li>
              ))}
            </ol>
            {/* One PIN role per phone (BUF-011): a referee signs out before the phone goes to the buffet. */}
            {key === 'buffet' && <p className="guide-note">{t('guide.buffet.note')}</p>}
          </section>
        ))}
      </div>
    </StartShell>
  );
}
