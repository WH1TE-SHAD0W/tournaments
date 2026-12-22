import { forwardRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Scale, X } from 'lucide-react';
import type { QualifiersView, TieDecider } from './playoffs-api';
import { canChooseDecider } from './playoffs-model';
import { PlayerName } from '@/components/PlayerName';

/**
 * The flashing notice (owner's decision of 2026-12-18, #413): shown while a tie for the last spot is open. It pulses
 * (the prototype's `live` animation, off under `prefers-reduced-motion`), says in text what is needed, and a tap opens
 * the tie's resolution below. Built from the prototype's info strip (`admin-info-strip`) as a full-width button.
 */
export function TieNotice({ waiting, onOpen }: { waiting: boolean; onOpen: () => void }) {
  const { t } = useTranslation('playoffs');
  return (
    <button type="button" className="admin-info-strip bracket-tie-notice" onClick={onOpen} aria-haspopup="true" aria-controls="bracket-tie-resolution">
      <Scale aria-hidden="true" />
      <span>
        <strong>{t('tie.noticeTitle')}</strong>
        <small>{waiting ? t('tie.noticeWaitingDetail') : t('tie.noticeDetail')}</small>
      </span>
    </button>
  );
}

const DECIDERS: readonly TieDecider[] = ['play_in', 'mini_round_robin', 'draw'];

/**
 * BRK-003 item 1, RUL-010 item 1: the tie's resolution. The players in the tie, and, when the server accepts a decider
 * now (`canChooseDecider`), the choice of play-in, mini round-robin or draw, sent to `POST .../tie-decider`. Otherwise it
 * says what the tie waits for. Composed from the prototype's panel (`admin-panel`, `PanelHeading`), its radio-like cards
 * (`admin-setup-check`) and its buttons (`admin-small-primary`, `admin-secondary-button`).
 */
export const TieResolution = forwardRef<
  HTMLHeadingElement,
  {
    view: QualifiersView;
    busy: boolean;
    error: string | null;
    onChoose: (decider: TieDecider) => void;
    onClose: () => void;
  }
>(function TieResolution({ view, busy, error, onChoose, onClose }, headingRef) {
  const { t } = useTranslation('playoffs');
  const [choice, setChoice] = useState<TieDecider | null>(null);
  const tie = view.lastSpotTie;
  if (!tie) return null;
  const choosable = canChooseDecider(view);
  const kindText = (kind: TieDecider) => t(`tie.option.${kind}.label`);

  let hint: string;
  if (tie.decider?.status === 'waiting') hint = t('tie.waiting', { kind: kindText(tie.decider.kind) });
  else if (tie.decider?.status === 'still_tied') hint = t('tie.stillTied', { kind: kindText(tie.decider.kind) });
  else if (view.groupTies.length > 0) hint = t('tie.groupTieFirst');
  else if (choosable) hint = t('tie.chooseHint');
  else hint = t('tie.criterionOpen');

  return (
    <section id="bracket-tie-resolution" className="admin-panel bracket-tie-resolution" aria-labelledby="bracket-tie-title">
      {/* The prototype's PanelHeading markup, with the heading focusable so the notice can move the focus here. */}
      <header className="admin-panel-heading">
        <div>
          <span>{t('tie.eyebrow')}</span>
          <h2 id="bracket-tie-title" ref={headingRef} tabIndex={-1}>
            {t('tie.title')}
          </h2>
        </div>
        <button type="button" className="admin-secondary-button bracket-icon-button" onClick={onClose} aria-label={t('tie.close')}>
          <X aria-hidden="true" />
        </button>
      </header>
      <p className="bracket-muted">{t('tie.players', { spots: tie.spots })}</p>
      <ul className="bracket-tie-names">
        {tie.players.map((p) => (
          <li key={p.playerId}>
            <Scale aria-hidden="true" />
            <strong><PlayerName player={p} /></strong>
            <small>{p.groupName}</small>
          </li>
        ))}
      </ul>
      <p className="bracket-tie-hint">{hint}</p>

      {choosable && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (choice && !busy) onChoose(choice);
          }}
        >
          <fieldset className="bracket-decider-options" disabled={busy}>
            <legend className="sr-only">{t('tie.optionsLabel')}</legend>
            {DECIDERS.map((kind) => (
              <label key={kind} className={`admin-setup-check bracket-decider-option${choice === kind ? ' bracket-decider-chosen' : ''}`}>
                <input type="radio" name="tie-decider" value={kind} checked={choice === kind} onChange={() => setChoice(kind)} />
                <div>
                  <strong>{kindText(kind)}</strong>
                  <small>{t(`tie.option.${kind}.detail`)}</small>
                </div>
              </label>
            ))}
          </fieldset>
          {error && (
            <p className="admin-form-error" role="alert">
              {error}
            </p>
          )}
          <button type="submit" className="admin-small-primary" disabled={busy || choice === null}>
            {busy ? t('tie.saving') : t('tie.choose')}
          </button>
        </form>
      )}
    </section>
  );
});
