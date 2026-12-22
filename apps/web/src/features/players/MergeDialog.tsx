import { useEffect, useRef } from 'react';
import { Copy, X } from 'lucide-react';
import { recordLabel } from './duplicates-model';
import { useTranslation } from 'react-i18next';
import { PlayerName } from '@/components/PlayerName';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])';

/** One record as the card shows it: what identifies it (the registration time, source, status, division) and its name. */
export interface RecordView {
  name: string;
  nickname?: string | null;
  /** The registration time as text; `null` when the record has none. */
  when: string | null;
  source: string;
  status: string;
  division: string;
}

/**
 * The merge confirmation (REG-004 AC2), a real dialog, true to merge.ts: the record that stays and the one that is deleted
 * are shown in their own blocks, each with its registration time, so two records with the same name stay apart. The text
 * says whose data stays (the kept record's; the deleted record's phone and e-mail are lost even when the kept one has none),
 * that the deleted record is gone for good, that its personal link stops at once, which link the player uses from now on,
 * what happens to the division, and that its group place and matches move to the kept record. The focus starts on Cancel;
 * Tab stays inside; Escape closes unless the merge is on its way. The screen closes it when the answer comes.
 */
export function MergeDialog({
  kept,
  removed,
  busy,
  onSwap,
  onCancel,
  onConfirm,
}: {
  kept: RecordView;
  removed: RecordView;
  busy: boolean;
  /** Swaps the two: the other record stays (the admin's choice is kept for the pair). */
  onSwap: () => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation('players');
  const dialog = useRef<HTMLElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const keptLabel = recordLabel(kept, t);
  const removedLabel = recordLabel(removed, t);

  // The focus moves into the dialog, onto the safe default.
  useEffect(() => {
    cancel.current?.focus();
  }, []);

  // While the merge runs every button is off: the focus goes to the dialog itself, which keeps it inside.
  useEffect(() => {
    if (busy) dialog.current?.focus();
  }, [busy]);

  // Escape and Tab are read at the document: the focus can be on the body while the request runs.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!busy) onCancel();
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
      if (event.shiftKey && (active === first || outside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || outside)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onCancel]);

  return (
    <div className="admin-dialog-backdrop">
      <section ref={dialog} tabIndex={-1} className="admin-dialog" role="dialog" aria-modal="true" aria-labelledby="merge-title" aria-describedby="merge-text">
        <header className="admin-dialog-heading">
          <Copy aria-hidden="true" />
          <h2 id="merge-title">{t('duplicates.dialog.title', { removed: removedLabel, kept: keptLabel })}</h2>
          <button type="button" className="admin-icon-button" aria-label={t('duplicates.dialog.close')} onClick={onCancel} disabled={busy}>
            <X aria-hidden="true" />
          </button>
        </header>
        <div id="merge-text" className="admin-dialog-text">
          <section className="admin-duplicate-block" data-record="kept">
            <h3>{t('duplicates.dialog.keptHeading')}</h3>
            <RecordLines record={kept} />
          </section>
          <section className="admin-duplicate-block" data-record="removed">
            <h3>{t('duplicates.dialog.removedHeading')}</h3>
            <RecordLines record={removed} />
          </section>
          <p>{t('duplicates.dialog.keeps', { kept: keptLabel })}</p>
          <p>{t('duplicates.dialog.removedGone', { removed: removedLabel })}</p>
          <p>{t('duplicates.dialog.contactLost')}</p>
          <p>{t('duplicates.dialog.link', { kept: keptLabel })}</p>
          <p>{t('duplicates.dialog.moves')}</p>
          <p>{t('duplicates.dialog.division')}</p>
        </div>
        <div className="admin-dialog-actions">
          <button type="button" className="admin-secondary-button" onClick={onSwap} disabled={busy}>
            {t('duplicates.dialog.swap')}
          </button>
          <button type="button" className="admin-secondary-button" ref={cancel} onClick={onCancel} disabled={busy}>
            {t('duplicates.dialog.cancel')}
          </button>
          <button type="button" className="admin-danger-button" disabled={busy} onClick={onConfirm}>
            {busy ? t('duplicates.dialog.submitting') : t('duplicates.dialog.confirm')}
          </button>
        </div>
      </section>
    </div>
  );
}

function RecordLines({ record }: { record: RecordView }) {
  const { t } = useTranslation('players');
  return (
    <ul className="admin-duplicate-lines">
      <li>
        <strong><PlayerName player={record} /></strong>
      </li>
      <li>{record.when ? t('review.registered', { when: record.when }) : t('duplicates.noTime')}</li>
      <li>{record.source}</li>
      <li>{record.status}</li>
      <li>{record.division}</li>
    </ul>
  );
}
