import { useRef, type ReactNode } from 'react';
import { useDialogBehaviour } from './dialog-behaviour';

/**
 * A question before a change on the setup screen. It names what happens, lists what is still missing (`notes`, a warning that
 * never blocks the change), and puts the focus on the safe button (Cancel). `idPrefix` names the title and text ids.
 */
export function SetupConfirmDialog({
  idPrefix,
  title,
  text,
  notes = [],
  notesLabel,
  confirmLabel,
  busyLabel,
  cancelLabel,
  busy,
  onCancel,
  onConfirm,
  returnTo,
  confirmOff = false,
  children,
}: {
  idPrefix: string;
  title: string;
  text: string;
  notes?: string[];
  notesLabel?: string;
  confirmLabel: string;
  busyLabel: string;
  cancelLabel: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  returnTo: HTMLElement | null;
  /** Turns the confirm button off without the busy label (a check still running); Cancel stays on. */
  confirmOff?: boolean;
  /** Shown under the notes: the state of the check the warnings come from. */
  children?: ReactNode;
}) {
  const dialog = useRef<HTMLElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useDialogBehaviour(dialog, cancel, onCancel, busy, returnTo);
  return (
    <div className="admin-dialog-backdrop setup-confirm-backdrop">
      <section
        ref={dialog}
        tabIndex={-1}
        className="admin-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${idPrefix}-title`}
        aria-describedby={`${idPrefix}-text`}
      >
        <header className="admin-dialog-heading">
          <h2 id={`${idPrefix}-title`}>{title}</h2>
        </header>
        <div id={`${idPrefix}-text`} className="admin-dialog-text">
          <p>{text}</p>
          {notes.length > 0 && (
            <div className="setup-confirm-notes">
              {notesLabel && <p>{notesLabel}</p>}
              <ul>
                {notes.map((note) => (
                  <li key={note}>{note}</li>
                ))}
              </ul>
            </div>
          )}
          {children}
        </div>
        <div className="admin-dialog-actions">
          <button ref={cancel} type="button" className="admin-secondary-button" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </button>
          <button type="button" className="admin-primary-button" onClick={onConfirm} disabled={busy || confirmOff}>
            {busy ? busyLabel : confirmLabel}
          </button>
        </div>
      </section>
    </div>
  );
}
