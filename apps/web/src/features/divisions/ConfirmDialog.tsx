import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])';

interface ConfirmDialogProps {
  icon: ReactNode;
  title: string;
  lines: readonly string[];
  confirmLabel: string;
  cancelLabel: string;
  closeLabel: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

/**
 * An in-app confirmation (never `confirm()`, web rules) for an edit on the divisions screen that cannot be undone, such as
 * a merge from the age timeline (#1112). Built like StageDialog: the focus starts on Cancel, Tab stays inside, Escape
 * cancels unless a save is running.
 */
export function ConfirmDialog({ icon, title, lines, confirmLabel, cancelLabel, closeLabel, busy, onCancel, onConfirm }: ConfirmDialogProps) {
  const dialog = useRef<HTMLElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const textId = useId();

  useEffect(() => {
    cancel.current?.focus();
  }, []);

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
      if (event.shiftKey && (active === first || active === sheet || outside)) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && (active === last || outside)) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onCancel]);

  return (
    <div className="admin-dialog-backdrop">
      <section ref={dialog} tabIndex={-1} className="admin-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={textId}>
        <header className="admin-dialog-heading">
          {icon}
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="admin-icon-button" aria-label={closeLabel} onClick={onCancel} disabled={busy}>
            <X aria-hidden="true" />
          </button>
        </header>
        <ul id={textId} className="admin-dialog-text">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <div className="admin-dialog-actions">
          <button ref={cancel} type="button" className="admin-text-button" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </button>
          <button type="button" className="admin-primary-button" onClick={onConfirm} disabled={busy}>
            {confirmLabel}
          </button>
        </div>
      </section>
    </div>
  );
}
