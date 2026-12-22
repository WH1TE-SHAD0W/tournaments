import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import {
  ArrowRight, BookOpen, ChevronDown, ChevronLeft, ChevronRight, FileDown, LayoutGrid, Link2, LogIn, QrCode,
  Radio, RotateCcw, Smartphone, Timer, Trophy,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { StartShell } from './StartShell';
import { useShowcase } from './useShowcase';
import { BrandLogo } from '@/components/BrandLogo';

/** DSH-013 item 2: the sections, in order. */
const SECTIONS = ['hero', 'register', 'score', 'live', 'bracket', 'admin', 'closing'] as const;
type SectionKey = (typeof SECTIONS)[number];

/** The sample match's points and sets (numbers, not copy). */
const DEMO = { points: [7, 5], sets: [2, 1] } as const;

/** The sample group's points; its names are synthetic copy in `locales/sk/start.json` (`docs/05-slovak.md`, DSH-013 item 6), never age or sex. */
const STANDINGS = [
  { key: 'demoFirst', points: 6 },
  { key: 'demoSecond', points: 4 },
  { key: 'demoThirdPlace', points: 2 },
] as const;

/**
 * `/` (DSH-008, DSH-013): a static showcase of the platform in full-screen sections, stepped through by
 * the previous and next buttons, the arrow keys, or normal scrolling and swiping. It has no login,
 * calls no endpoint (the header checks the organiser session, DSH-014) and loads no tournament data. The hero carries the app's name and logo (PLT-012)
 * from the top bar's brand parts. The demo pictures are hidden from screen readers: the text beside
 * them says it. No v0 design exists for it, so it is composed from the public site's parts (ADR 0015):
 * the top bar and its brand, the event strip, the dashboard panel, the table card, the standings row
 * and the outline action.
 */
export function StartPage() {
  const { t } = useTranslation('start');
  const { t: tBrand } = useTranslation('dashboard');
  const { current, goTo, register, root } = useShowcase(SECTIONS.length);
  const titleOf = (key: SectionKey) => (key === 'hero' ? t('home.title') : t(`home.showcase.${key}.title`));

  return (
    <StartShell fill>
      <div ref={root} className="showcase" aria-label={t('home.showcase.label')} role="region">
        <Section index={0} register={register} labelledBy="showcase-hero" className="showcase-hero">
          <p className="brand showcase-brand">
            <BrandLogo className="brand-mark" />
            <span>{tBrand('brand.name')}<span className="brand-period">{tBrand('brand.period')}</span></span>
          </p>
          <p className="start-eyebrow">{t('home.eyebrow')}</p>
          <h1 id="showcase-hero">{t('home.title')}</h1>
          <p className="start-lead">{t('home.lead')}</p>
          <div className="start-actions showcase-hero-actions">
            <Link className="start-primary" to="/turnaje">
              {t('home.tournaments')}
              <ArrowRight aria-hidden="true" />
            </Link>
          </div>
          <p className="showcase-hint" aria-hidden="true"><ChevronDown />{t('home.showcase.hint')}</p>
        </Section>

        <Feature index={1} sectionKey="register" register={register} icon={<QrCode />}>
          <div className="dashboard-panel showcase-demo showcase-register" aria-hidden="true">
            <div className="showcase-qr"><QrCode /></div>
            <div className="showcase-demo-lines">
              <strong>{t('home.showcase.register.demoName')}</strong>
              <span className="showcase-ok">{t('home.showcase.register.demoStatus')}</span>
              <span className="showcase-muted"><Link2 />{t('home.showcase.register.demoLink')}</span>
              <span className="showcase-muted">{t('home.showcase.register.demoGroup')}</span>
            </div>
          </div>
        </Feature>

        <Feature index={2} sectionKey="score" register={register} icon={<Smartphone />}>
          <div className="dashboard-panel showcase-demo showcase-score" aria-hidden="true">
            <div className="showcase-score-side showcase-score-serving">
              <span className="showcase-muted">{t('home.showcase.score.demoServe')}</span>
              <strong>{t('home.showcase.score.demoHome')}</strong>
              <span className="showcase-score-points">{DEMO.points[0]}</span>
            </div>
            <div className="showcase-score-side">
              <span className="showcase-muted">&nbsp;</span>
              <strong>{t('home.showcase.score.demoAway')}</strong>
              <span className="showcase-score-points">{DEMO.points[1]}</span>
            </div>
            <div className="showcase-score-tools">
              <span className="outline-action"><RotateCcw />{t('home.showcase.score.demoUndo')}</span>
              <span className="outline-action"><Timer />{t('home.showcase.score.demoTimeout')}</span>
            </div>
          </div>
        </Feature>

        <Feature index={3} sectionKey="live" register={register} icon={<Radio />}>
          <div className="table-card table-card-live showcase-demo showcase-table" aria-hidden="true">
            <div className="showcase-table-top">
              <strong>{t('home.showcase.live.demoTable')}</strong>
              <span className="showcase-live"><span className="live-pulse" />{t('home.showcase.live.demoLive')}</span>
            </div>
            <div className="showcase-table-row"><span>{t('home.showcase.live.demoHome')}</span><strong>{DEMO.sets[0]}</strong></div>
            <div className="showcase-table-row"><span>{t('home.showcase.live.demoAway')}</span><strong>{DEMO.sets[1]}</strong></div>
            <div className="showcase-table-next showcase-muted">{t('home.showcase.live.demoNext')}</div>
          </div>
        </Feature>

        <Feature index={4} sectionKey="bracket" register={register} icon={<Trophy />}>
          <div className="showcase-bracket" aria-hidden="true">
            <div className="dashboard-panel showcase-demo showcase-standings">
              <div className="showcase-standings-head">
                <strong>{t('home.showcase.bracket.demoGroup')}</strong>
                <span className="showcase-muted">{t('home.showcase.bracket.demoPoints')}</span>
              </div>
              {STANDINGS.map((row, i) => (
                <div key={row.key} className="showcase-standings-row">
                  <span className="showcase-rank">{i + 1}</span>
                  <span>{t(`home.showcase.bracket.${row.key}`)}</span>
                  <strong>{row.points}</strong>
                </div>
              ))}
            </div>
            <div className="showcase-finals">
              <span className="showcase-final"><Trophy />{t('home.showcase.bracket.demoFinal')}</span>
              <span className="showcase-third">{t('home.showcase.bracket.demoThird')}</span>
            </div>
          </div>
        </Feature>

        <Feature index={5} sectionKey="admin" register={register} icon={<LayoutGrid />}>
          <ul className="dashboard-panel showcase-demo start-points showcase-admin" aria-hidden="true">
            <li><span className="start-point-icon"><LayoutGrid /></span><span>{t('home.showcase.admin.demoControl')}</span></li>
            <li><span className="start-point-icon"><FileDown /></span><span>{t('home.showcase.admin.demoExport')}</span></li>
            <li><span className="start-point-icon"><Trophy /></span><span>{t('home.showcase.admin.demoDiplomas')}</span></li>
          </ul>
        </Feature>

        <Section index={6} register={register} labelledBy="showcase-closing" className="showcase-closing">
          <p className="start-eyebrow">{t('home.showcase.closing.eyebrow')}</p>
          <h2 id="showcase-closing">{t('home.showcase.closing.title')}</h2>
          <p className="start-lead">{t('home.showcase.closing.text')}</p>
          <div className="start-actions">
            <Link className="start-primary" to="/turnaje">
              {t('home.showcase.closing.tournaments')}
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
        </Section>
      </div>

      <nav className="showcase-nav" aria-label={t('home.showcase.nav')}>
        <button
          type="button"
          className="icon-button showcase-prev"
          aria-label={t('home.showcase.previous')}
          disabled={current === 0}
          onClick={() => goTo(current - 1)}
        >
          <ChevronLeft />
        </button>
        <ol className="showcase-dots">
          {SECTIONS.map((key, i) => (
            <li key={key}>
              <button
                type="button"
                className="showcase-dot"
                aria-label={t('home.showcase.goTo', { index: i + 1, count: SECTIONS.length, title: titleOf(key) })}
                aria-current={i === current ? 'step' : undefined}
                onClick={() => goTo(i)}
              />
            </li>
          ))}
        </ol>
        <span className="showcase-position" aria-live="polite">
          {t('home.showcase.position', { index: current + 1, count: SECTIONS.length })}
        </span>
        <button
          type="button"
          className="icon-button showcase-next"
          aria-label={t('home.showcase.next')}
          disabled={current === SECTIONS.length - 1}
          onClick={() => goTo(current + 1)}
        >
          <ChevronRight />
        </button>
      </nav>
    </StartShell>
  );
}

type Register = (index: number) => (element: HTMLElement | null) => void;

function Section({ index, register, labelledBy, className, children }: {
  index: number; register: Register; labelledBy: string; className?: string; children: ReactNode;
}) {
  return (
    <section ref={register(index)} className={`showcase-section ${className ?? ''}`} aria-labelledby={labelledBy} data-section={index} tabIndex={-1}>
      <div className="showcase-inner">{children}</div>
    </section>
  );
}

function Feature({ index, sectionKey, register, icon, children }: {
  index: number; sectionKey: Exclude<SectionKey, 'hero' | 'closing'>; register: Register; icon: ReactNode; children: ReactNode;
}) {
  const { t } = useTranslation('start');
  const id = `showcase-${sectionKey}`;
  return (
    <Section index={index} register={register} labelledBy={id}>
      <div className="showcase-feature">
        <div className="showcase-copy">
          <p className="start-eyebrow"><span className="start-point-icon showcase-icon" aria-hidden="true">{icon}</span>{t(`home.showcase.${sectionKey}.eyebrow`)}</p>
          <h2 id={id}>{t(`home.showcase.${sectionKey}.title`)}</h2>
          <p className="start-lead">{t(`home.showcase.${sectionKey}.text`)}</p>
        </div>
        {children}
      </div>
    </Section>
  );
}
