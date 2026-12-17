import { useEffect, useRef } from 'react';
import { Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { TableRow } from './tables-model';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])';

/**
 * The removal confirmation (TAB-001 item 1), a real dialog like the withdraw one: it names the table, the focus starts on
 * the safe default (Cancel), Tab and Shift+Tab stay inside, Escape closes it unless the request is on its way. A lost
 * answer keeps it open: the same request sent again carries the same request id, so the table is removed once.
 */
export function TableRemoveDialog({
  table,
  busy,
  failure,
  onCancel,
  onConfirm,
}: {
  table: TableRow;
  busy: boolean;
  failure: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation('admin');
  const dialog = useRef<HTMLElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancel.current?.focus();
  }, []);

  // Escape and Tab are read at the document, so Tab stays in the dialog even when the focus has fallen onto the body.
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
      <section
        ref={dialog}
        tabIndex={-1}
        className="admin-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tables-remove-title"
        aria-describedby="tables-remove-text"
      >
        <header className="admin-dialog-heading">
          <Trash2 aria-hidden="true" />
          <h2 id="tables-remove-title">{t('setup.tables.removeDialog.title', { label: table.label })}</h2>
          <button type="button" className="admin-icon-button" aria-label={t('setup.tables.removeDialog.close')} onClick={onCancel} disabled={busy}>
            <X aria-hidden="true" />
          </button>
        </header>
        <div id="tables-remove-text" className="admin-dialog-text">
          <p>{t('setup.tables.removeDialog.text', { label: table.label })}</p>
          <p>{t('setup.tables.removeDialog.matches')}</p>
        </div>
        {failure && (
          <p className="admin-field-error" role="alert">
            {failure}
          </p>
        )}
        <div className="admin-dialog-actions">
          <button ref={cancel} type="button" className="admin-secondary-button" onClick={onCancel} disabled={busy}>
            {t('setup.tables.removeDialog.cancel')}
          </button>
          <button type="button" className="admin-primary-button" onClick={onConfirm} disabled={busy}>
            {busy ? t('setup.tables.removeDialog.removing') : t('setup.tables.removeDialog.confirm')}
          </button>
        </div>
      </section>
    </div>
  );
}
