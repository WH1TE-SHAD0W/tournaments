import { useEffect, useRef } from 'react';
import { Lock, Play, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { confirmLines, type ConfirmLine, type SentMove } from './stage-model';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])';

/**
 * The stage confirmation (DIV-004 AC2), a real dialog modelled on the withdraw dialog: the focus starts on the safe
 * default, Cancel; Tab and Shift+Tab stay inside; Escape closes it unless the move is on its way. The lines say only
 * what the server does (stage-model.ts `confirmLines`). `failure` is the text of a lost answer: the dialog stays open so
 * the same move is sent again with the same request id.
 */
export function StageDialog({
  name,
  move,
  failure,
  busy,
  onCancel,
  onConfirm,
}: {
  name: string;
  move: SentMove;
  /** The text of a lost answer, or null. Other refusals close the dialog and show their text on the page. */
  failure: string | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation('divisions');
  const dialog = useRef<HTMLElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const Icon = move === 'start' ? Play : Lock;
  // Every line is a literal key, so the translation keys are checked (i18n types).
  const lineText: Record<ConfirmLine, string> = {
    'start.draws': t('screen.stage.dialog.start.draws'),
    'start.registration': t('screen.stage.dialog.start.registration'),
    'start.time': t('screen.stage.dialog.start.time'),
    'start.stillEditable': t('screen.stage.dialog.start.stillEditable'),
    'start.noRename': t('screen.stage.dialog.start.noRename'),
    'start.format': t('screen.stage.dialog.start.format'),
    'lock.locks': t('screen.stage.dialog.lock.locks'),
    'lock.matches': t('screen.stage.dialog.lock.matches'),
    'lock.queues': t('screen.stage.dialog.lock.queues'),
    'lock.everyPlayer': t('screen.stage.dialog.lock.everyPlayer'),
    noBack: t('screen.stage.dialog.noBack'),
  };

  // The focus moves into the dialog, onto the safe default.
  useEffect(() => {
    cancel.current?.focus();
  }, []);

  // While the move is on its way every button is off, so the focus stays on the dialog itself. When it ends with a failure
  // (a lost answer keeps the dialog open), the focus goes to Cancel, from where Tab reaches the retry.
  const wasBusy = useRef(false);
  useEffect(() => {
    if (busy) {
      wasBusy.current = true;
      dialog.current?.focus();
    } else if (wasBusy.current) {
      wasBusy.current = false;
      cancel.current?.focus();
    }
  }, [busy]);

  // Escape and Tab are read at the document: the focus can be on the body while the move runs, and Tab must stay inside.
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
      // The section itself is an edge too: Shift+Tab from it must not leave the dialog (as WithdrawDialog does).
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
  }, [busy, onCancel]);

  return (
    <div className="admin-dialog-backdrop">
      <section ref={dialog} tabIndex={-1} className="admin-dialog" role="dialog" aria-modal="true" aria-labelledby="stage-title" aria-describedby="stage-text">
        <header className="admin-dialog-heading">
          <Icon aria-hidden="true" />
          <h2 id="stage-title">{t(move === 'start' ? 'screen.stage.dialog.startTitle' : 'screen.stage.dialog.lockTitle', { name })}</h2>
          <button type="button" className="admin-icon-button" aria-label={t('screen.stage.dialog.close')} onClick={onCancel} disabled={busy}>
            <X aria-hidden="true" />
          </button>
        </header>
        <ul id="stage-text" className="admin-dialog-text">
          {confirmLines(move).map((line) => (
            <li key={line}>{lineText[line]}</li>
          ))}
        </ul>
        {failure && (
          <p className="admin-form-error" role="alert">
            {failure}
          </p>
        )}
        <div className="admin-dialog-actions">
          <button ref={cancel} type="button" className="admin-text-button" onClick={onCancel} disabled={busy}>
            {t('screen.stage.dialog.cancel')}
          </button>
          <button type="button" className="admin-primary-button" onClick={onConfirm} disabled={busy}>
            {t(move === 'start' ? 'screen.stage.dialog.startConfirm' : 'screen.stage.dialog.lockConfirm')}
          </button>
        </div>
      </section>
    </div>
  );
}
