import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Trophy } from 'lucide-react';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])';

/**
 * BRK-004 item 3: the in-app confirmation before the bracket is created (never `window.confirm`). Modelled on the stage
 * dialog (divisions/StageDialog.tsx, `admin-dialog*` classes): the focus starts on the safe default, Cancel; Tab stays
 * inside; Escape closes it unless the confirmation is on its way.
 */
export function ConfirmBracketDialog({
  modeName,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  modeName: string;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation('playoffs');
  const dialog = useRef<HTMLElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancel.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault();
        onCancel();
        return;
      }
      if (event.key !== 'Tab' || !dialog.current) return;
      const items = Array.from(dialog.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onCancel]);

  return (
    <div className="admin-dialog-backdrop">
      <section ref={dialog} className="admin-dialog" role="dialog" aria-modal="true" aria-labelledby="bracket-confirm-title" tabIndex={-1}>
        <header className="admin-dialog-heading">
          <Trophy aria-hidden="true" />
          <h2 id="bracket-confirm-title">{t('confirm.dialogTitle', { mode: modeName })}</h2>
        </header>
        <div className="admin-dialog-text">
          <p>{t('confirm.dialogMatches')}</p>
          <p>{t('confirm.dialogFinal')}</p>
        </div>
        {error && (
          <p className="admin-form-error" role="alert">
            {error}
          </p>
        )}
        <div className="admin-dialog-actions">
          <button ref={cancel} type="button" className="admin-secondary-button" onClick={onCancel} disabled={busy}>
            {t('confirm.cancel')}
          </button>
          <button type="button" className="admin-small-primary" onClick={onConfirm} disabled={busy}>
            {busy ? t('confirm.saving') : t('confirm.submit')}
          </button>
        </div>
      </section>
    </div>
  );
}
