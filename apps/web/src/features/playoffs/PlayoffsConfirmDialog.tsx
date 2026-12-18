import { useEffect, useRef, type ReactNode } from 'react';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])';

/**
 * The in-app confirmation of the playoffs screen (never `window.confirm`), shared by confirming the bracket
 * (BRK-004 item 3) and completing the division (BRK-006 item 1). Modelled on the stage dialog
 * (divisions/StageDialog.tsx, `admin-dialog*` classes): the focus starts on the safe default, Cancel; Tab stays inside;
 * Escape closes it unless the request is on its way.
 */
export function PlayoffsConfirmDialog({
  titleId,
  icon,
  title,
  children,
  cancelLabel,
  submitLabel,
  busyLabel,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  titleId: string;
  icon: ReactNode;
  title: string;
  children: ReactNode;
  cancelLabel: string;
  submitLabel: string;
  busyLabel: string;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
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
      <section ref={dialog} className="admin-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <header className="admin-dialog-heading">
          {icon}
          <h2 id={titleId}>{title}</h2>
        </header>
        <div className="admin-dialog-text">{children}</div>
        {error && (
          <p className="admin-form-error" role="alert">
            {error}
          </p>
        )}
        <div className="admin-dialog-actions">
          <button ref={cancel} type="button" className="admin-secondary-button" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </button>
          <button type="button" className="admin-small-primary" onClick={onConfirm} disabled={busy}>
            {busy ? busyLabel : submitLabel}
          </button>
        </div>
      </section>
    </div>
  );
}
