import { useEffect, useRef } from 'react';
import { Copy, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])';

/**
 * The merge confirmation (REG-004 AC2), a real dialog. The text says what merge.ts does: whose data stays, that the other
 * record is deleted for good, that its personal link stops at once and which link the player uses from now on, and that
 * its group place and matches move to the kept record. The focus starts on Cancel; Tab stays inside; Escape closes unless
 * the merge is on its way. The screen closes it when the answer comes.
 */
export function MergeDialog({
  keptName,
  removedName,
  busy,
  onCancel,
  onConfirm,
}: {
  keptName: string;
  removedName: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation('players');
  const dialog = useRef<HTMLElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);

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
          <h2 id="merge-title">{t('duplicates.dialog.title', { removed: removedName, kept: keptName })}</h2>
          <button type="button" className="admin-icon-button" aria-label={t('duplicates.dialog.close')} onClick={onCancel} disabled={busy}>
            <X aria-hidden="true" />
          </button>
        </header>
        <div id="merge-text" className="admin-dialog-text">
          <p>{t('duplicates.dialog.keeps', { kept: keptName })}</p>
          <p>{t('duplicates.dialog.removed', { removed: removedName })}</p>
          <p>{t('duplicates.dialog.link', { removed: removedName, kept: keptName })}</p>
          <p>{t('duplicates.dialog.moves', { kept: keptName })}</p>
        </div>
        <div className="admin-dialog-actions">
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
