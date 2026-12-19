import { useEffect, useRef } from 'react';
import { RefreshCw, Shuffle, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { afterAccept, type Review, type ReviewRow } from './split-model';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])';

/**
 * The suggestion review (DIV-002 AC2-4): a real dialog, modelled on StageDialog. The rows are the review the admin
 * opened (`review`), not the live data: a change of the data shows as `stale` and blocks the accept until the admin
 * reads the suggestion again. Nothing is sent from here; the page sends the rows of `review` on accept.
 */
export function SplitReviewDialog({
  review,
  stale,
  busy,
  failure,
  notice,
  onChoose,
  onIgnore,
  onAccept,
  onRefresh,
}: {
  review: Review;
  stale: boolean;
  busy: boolean;
  /** The text of a refusal or a lost answer; the dialog stays open so the admin can read the list again. */
  failure: string | null;
  /** What a refresh of the review just did (announced), or null. */
  notice: string | null;
  onChoose: (playerId: string, divisionId: string | null) => void;
  onIgnore: () => void;
  onAccept: () => void;
  onRefresh: () => void;
}) {
  const { t } = useTranslation('divisions');
  const dialog = useRef<HTMLElement>(null);
  const ignore = useRef<HTMLButtonElement>(null);
  const refresh = useRef<HTMLButtonElement>(null);
  const sawBusy = useRef(false);
  const sawStale = useRef(false);
  const counts = afterAccept(review);
  const kept = review.rows.filter((row) => row.chosen !== null).length;
  const acceptBlocked = busy || stale || kept === 0;

  // The focus starts on the safe default: ignoring the suggestion changes nothing.
  useEffect(() => {
    ignore.current?.focus();
  }, []);

  // While a request runs the buttons are off, so the focus stays on the dialog. When it ends (a refusal, a lost answer)
  // the focus goes to the safe default, so it is never lost on a disabled button (as StageDialog does).
  useEffect(() => {
    if (busy) {
      sawBusy.current = true;
      dialog.current?.focus();
    } else if (sawBusy.current) {
      sawBusy.current = false;
      ignore.current?.focus();
    }
  }, [busy]);

  // The accept is off while the review is stale: the focus goes to the refresh that answers it. After a refresh (the
  // stale notice is gone) the focus goes to the safe default.
  useEffect(() => {
    if (stale) {
      sawStale.current = true;
      refresh.current?.focus();
    } else if (sawStale.current) {
      sawStale.current = false;
      ignore.current?.focus();
    }
  }, [stale]);

  // Escape and Tab are read at the document, so Tab stays inside the dialog while a request runs (as StageDialog does).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!busy) onIgnore();
        return;
      }
      if (event.key !== 'Tab') return;
      const sheet = dialog.current;
      if (!sheet) return;
      const items = Array.from(sheet.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) {
        event.preventDefault();
        sheet.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const outside = !(active instanceof Node) || !sheet.contains(active);
      if (event.shiftKey && (active === first || active === sheet || outside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || outside)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onIgnore]);

  return (
    <div className="admin-dialog-backdrop">
      <section ref={dialog} tabIndex={-1} className="admin-dialog admin-split-dialog" role="dialog" aria-modal="true" aria-labelledby="split-dialog-title" aria-describedby="split-dialog-intro">
        <header className="admin-dialog-heading">
          <Shuffle aria-hidden="true" />
          <h2 id="split-dialog-title">{t('suggestion.title')}</h2>
          <button type="button" className="admin-icon-button" aria-label={t('suggestion.dialog.close')} onClick={onIgnore} disabled={busy}>
            <X aria-hidden="true" />
          </button>
        </header>
        <p id="split-dialog-intro" className="admin-dialog-text">
          {t('suggestion.dialog.intro')}
        </p>

        {stale && (
          <div className="admin-notice admin-notice-stale" role="alert">
            <span>{t('suggestion.dialog.stale')}</span>
            <button ref={refresh} className="admin-secondary-button" type="button" onClick={onRefresh} disabled={busy}>
              <RefreshCw aria-hidden="true" />
              {t('suggestion.refresh')}
            </button>
          </div>
        )}

        {notice && (
          <p className="admin-notice" role="status">
            {notice}
          </p>
        )}

        <ul className="admin-split-targets" aria-label={t('suggestion.dialog.countsLabel')}>
          {counts.map((count) => (
            <li key={count.divisionId} className={count.small ? 'admin-split-small' : undefined}>
              <span>{t('suggestion.afterAccept', { name: count.name, count: count.after })}</span>
              {count.small && <span className="admin-split-small-text">{t('suggestion.tooFew', { name: count.name, count: count.after })}</span>}
            </li>
          ))}
        </ul>

        <ul className="admin-split-rows">
          {review.rows.map((row) => (
            <SplitRow key={row.playerId} row={row} targets={review.targets} busy={busy} onChoose={onChoose} />
          ))}
        </ul>

        {kept === 0 && <p className="admin-split-hint">{t('suggestion.dialog.noneChosen')}</p>}
        {failure && (
          <p className="admin-form-error" role="alert">
            {failure}
          </p>
        )}

        <div className="admin-dialog-actions">
          <button ref={ignore} type="button" className="admin-text-button" onClick={onIgnore} disabled={busy}>
            {t('suggestion.dialog.ignore')}
          </button>
          <button type="button" className="admin-primary-button" onClick={onAccept} disabled={acceptBlocked}>
            {t('suggestion.dialog.accept')}
          </button>
        </div>
      </section>
    </div>
  );
}

function SplitRow({
  row,
  targets,
  busy,
  onChoose,
}: {
  row: ReviewRow;
  targets: Review['targets'];
  busy: boolean;
  onChoose: (playerId: string, divisionId: string | null) => void;
}) {
  const { t } = useTranslation('divisions');
  const ageText = row.age === null ? t('suggestion.dialog.ageUnknown') : t('suggestion.dialog.ageKnown', { age: row.age });
  const sexText = row.sex === 'male' ? t('suggestion.dialog.sexMale') : row.sex === 'female' ? t('suggestion.dialog.sexFemale') : t('suggestion.dialog.sexUnknown');
  return (
    <li className="admin-split-row">
      <div className="admin-split-player">
        <strong>{row.name}</strong>
        <span className="admin-muted-count">{`${ageText} · ${sexText}`}</span>
        {row.fitsTwo && <span className="admin-split-fits-two">{t('suggestion.fitsTwo')}</span>}
        {row.reason && <span className="admin-split-reason">{t('suggestion.unplacedLine', { name: row.name, reason: t(`suggestion.reason.${row.reason}`) })}</span>}
      </div>
      <label className="admin-field admin-split-choice">
        <select
          aria-label={t('suggestion.dialog.chooseFor', { name: row.name })}
          value={row.chosen ?? ''}
          disabled={busy}
          onChange={(event) => onChoose(row.playerId, event.target.value === '' ? null : event.target.value)}
        >
          <option value="">{t('suggestion.dialog.leaveOut')}</option>
          {targets.map((target) => (
            <option key={target.id} value={target.id}>
              {target.name}
            </option>
          ))}
        </select>
      </label>
      {row.chosen === null && <span className="admin-muted-count">{t('suggestion.dialog.leftOut')}</span>}
    </li>
  );
}
