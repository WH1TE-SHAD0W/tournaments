import { forwardRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Scale, X } from 'lucide-react';
import type { TieDecider } from './playoffs-api';
import type { OpenTie } from './playoffs-model';
import { PlayerName } from '@/components/PlayerName';

/**
 * The flashing notice (owner's decision of 2026-12-18, #413): shown while a tie for the last spot or inside a group
 * is open; for a group it names the group (RUL-010 item 5). It pulses
 * (the prototype's `live` animation, off under `prefers-reduced-motion`), says in text what is needed, and a tap opens
 * the tie's resolution below. Built from the prototype's info strip (`admin-info-strip`) as a full-width button.
 */
export function TieNotice({ ties, onOpen }: { ties: readonly OpenTie[]; onOpen: () => void }) {
  const { t } = useTranslation('playoffs');
  const groups = ties.flatMap((tie) => tie.groupName ?? []).join(', ');
  const waiting = ties.some((tie) => tie.decider?.status === 'waiting') && !ties.some((tie) => tie.choosable);
  return (
    <button type="button" className="admin-info-strip bracket-tie-notice" onClick={onOpen} aria-haspopup="true" aria-controls="bracket-tie-resolution">
      <Scale aria-hidden="true" />
      <span>
        <strong>{groups ? t('tie.noticeGroupTitle', { groups }) : t('tie.noticeTitle')}</strong>
        <small>{waiting ? t('tie.noticeWaitingDetail') : t('tie.noticeDetail')}</small>
      </span>
    </button>
  );
}

const DECIDERS: readonly TieDecider[] = ['play_in', 'mini_round_robin', 'draw'];

/**
 * BRK-003 item 1, RUL-010 items 1 and 5: the resolution of the open ties. Each tie lists its players and, when the server
 * accepts a decider now, its own choice of play-in, mini round-robin or draw, sent to `POST .../tie-decider`. Otherwise it
 * says what the tie waits for. Composed from the prototype's panel (`admin-panel`, `PanelHeading`), its radio-like cards
 * (`admin-setup-check`) and its buttons (`admin-small-primary`, `admin-secondary-button`).
 */
export const TieResolution = forwardRef<
  HTMLHeadingElement,
  {
    ties: readonly OpenTie[];
    busy: boolean;
    /** The last refusal, and the tie it was for. */
    error: { tieKey: string; text: string } | null;
    onChoose: (tie: OpenTie, decider: TieDecider) => void;
    onClose: () => void;
  }
>(function TieResolution({ ties, busy, error, onChoose, onClose }, headingRef) {
  const { t } = useTranslation('playoffs');
  if (ties.length === 0) return null;
  const afterGroups = ties.some((tie) => tie.groupId !== null);

  return (
    <section id="bracket-tie-resolution" className="admin-panel bracket-tie-resolution" aria-labelledby="bracket-tie-title">
      {/* The prototype's PanelHeading markup, with the heading focusable so the notice can move the focus here. */}
      <header className="admin-panel-heading">
        <div>
          <span>{t(afterGroups ? 'tie.eyebrowGroup' : 'tie.eyebrow')}</span>
          <h2 id="bracket-tie-title" ref={headingRef} tabIndex={-1}>
            {t('tie.title')}
          </h2>
        </div>
        <button type="button" className="admin-secondary-button bracket-icon-button" onClick={onClose} aria-label={t('tie.close')}>
          <X aria-hidden="true" />
        </button>
      </header>
      {ties.map((tie) => (
        // A tie of other players is another tie: its choice starts empty.
        <TieChoice
          key={`${tie.key}:${tie.players.map((p) => p.playerId).join()}`}
          tie={tie}
          named={afterGroups}
          busy={busy}
          error={error?.tieKey === tie.key ? error.text : null}
          onChoose={(decider) => onChoose(tie, decider)}
        />
      ))}
    </section>
  );
});

function TieChoice({ tie, named, busy, error, onChoose }: { tie: OpenTie; named: boolean; busy: boolean; error: string | null; onChoose: (decider: TieDecider) => void }) {
  const { t } = useTranslation('playoffs');
  const [choice, setChoice] = useState<TieDecider | null>(null);
  const kindText = (kind: TieDecider) => t(`tie.option.${kind}.label`);
  const name = tie.groupName ?? t('qualifiers.tieLabel');

  let hint: string;
  if (tie.decider?.status === 'waiting') hint = t('tie.waiting', { kind: kindText(tie.decider.kind) });
  else if (tie.decider?.status === 'still_tied') hint = t('tie.stillTied', { kind: kindText(tie.decider.kind) });
  else if (tie.choosable) hint = t('tie.chooseHint');
  else if (named) hint = t('tie.groupTieFirst');
  else hint = t('tie.criterionOpen');

  return (
    <div className="bracket-tie-choice" role="group" aria-label={name}>
      {named && <h3>{name}</h3>}
      <p className="bracket-muted">{tie.spots === null ? t('tie.playersOnly') : t('tie.players', { spots: tie.spots })}</p>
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

      {tie.choosable && (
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
                <input type="radio" name={`tie-decider-${tie.key}`} value={kind} checked={choice === kind} onChange={() => setChoice(kind)} />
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
    </div>
  );
}
