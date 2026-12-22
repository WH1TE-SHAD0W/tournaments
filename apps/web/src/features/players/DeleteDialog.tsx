import { playerNameText } from '@/lib/player-name';
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { translateErrorCode } from '@/lib/i18n';
import { RpcError, isNoAnswer } from '@/lib/rpc';
import { adminRequest } from '../admin/admin-api';
import { deletePlayer, type AdminPlayer, type DeleteAnswer } from './players-api';

/** What the dialog reports to the screen: what the server did with the record, or that the player is no longer there. */
export type DeleteOutcome = { kind: 'deleted'; playerId: string; mode: DeleteAnswer['mode'] } | { kind: 'gone'; playerId: string };

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])';

/** Codes this dialog has its own text for (PRV-004 Default: stale version, not found); any other code reads the shared text. */
const OWN_TEXT = new Set(['STALE_VERSION', 'VALIDATION_ERROR', 'INTERNAL_ERROR']);

/**
 * An answer that does not say whether the delete was saved: no answer at all, a request with the same id still running
 * (REQUEST_IN_PROGRESS), a conflict of ids (CONFLICT), or a gateway failure (520 and above). The text must not say that
 * nothing changed then.
 */
function outcomeUnknown(error: unknown): boolean {
  if (isNoAnswer(error)) return true;
  if (!(error instanceof RpcError)) return false;
  return error.code === 'REQUEST_IN_PROGRESS' || error.code === 'CONFLICT' || error.status >= 520;
}

/**
 * The delete confirmation (PRV-004 item 1), composed from the withdraw dialog (ADR 0015: v0 has no design for it). It
 * names the player and says the delete cannot be undone. The focus starts on the safe default, Cancel; Tab stays
 * inside; Escape closes it unless the request is on its way. Confirm sends the record's version as the list read it,
 * with the request id the RPC client adds: the same delete sent again after a lost answer keeps its id, so the server
 * answers it once. Every failure reads the list again; a stale version keeps the dialog open on the fresh record.
 */
export function DeleteDialog({
  player,
  onCancel,
  onDone,
  onRefresh,
}: {
  player: AdminPlayer;
  /** Closes without a change; the screen puts the focus back where it still exists. */
  onCancel: () => void;
  onDone: (outcome: DeleteOutcome) => void;
  /** Reads the players and the duplicate pairs again: after every failure, since the answer may have been saved. */
  onRefresh: () => void;
}) {
  const { t } = useTranslation('players');
  const queryClient = useQueryClient();
  const dialog = useRef<HTMLElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [failure, setFailure] = useState<string | null>(null);
  /** Set by a failed answer: once the request is over, the focus goes back onto a dialog button. */
  const failedNow = useRef(false);

  const remove = useMutation({
    mutationFn: (version: string) => adminRequest(queryClient, () => deletePlayer(player.id, version)),
    onSuccess: (answer) => onDone({ kind: 'deleted', playerId: player.id, mode: answer.mode }),
    onError: (error) => {
      failedNow.current = true;
      onRefresh();
      if (outcomeUnknown(error)) {
        setFailure(t('delete.noAnswer'));
        return;
      }
      if (error instanceof RpcError && error.code === 'NOT_FOUND') {
        onDone({ kind: 'gone', playerId: player.id });
        return;
      }
      if (error instanceof RpcError) {
        const reason = OWN_TEXT.has(error.code) ? t(`delete.errors.${error.code as 'STALE_VERSION'}`) : translateErrorCode(error.code);
        setFailure(`${t('delete.refused')} ${reason}`);
        return;
      }
      setFailure(t('delete.refused'));
    },
  });
  const busy = remove.isPending;
  const version = player.updatedAt ?? null;

  // PRV-004 item 1: the focus moves into the dialog, onto the safe default.
  useEffect(() => {
    cancel.current?.focus();
  }, []);

  // While the request runs every button is off, so the focus goes to the dialog itself (it stays inside). After a failure
  // the request is over and the focus goes back onto a dialog button.
  useEffect(() => {
    if (busy) {
      dialog.current?.focus();
      return;
    }
    if (failedNow.current) {
      failedNow.current = false;
      cancel.current?.focus();
    }
  }, [busy]);

  // Escape and Tab are read at the document, as in the withdraw dialog: the focus can be on the body while a request
  // runs, and Tab must still stay in the dialog then.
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
      <section ref={dialog} tabIndex={-1} className="admin-dialog" role="dialog" aria-modal="true" aria-labelledby="delete-title" aria-describedby="delete-text">
        <header className="admin-dialog-heading">
          <Trash2 aria-hidden="true" />
          <h2 id="delete-title">{t('delete.dialog.title', { name: playerNameText(player) })}</h2>
          <button type="button" className="admin-icon-button" aria-label={t('form.close')} onClick={onCancel} disabled={busy}>
            <X aria-hidden="true" />
          </button>
        </header>
        <div id="delete-text" className="admin-dialog-text">
          <p>{t('delete.dialog.what')}</p>
          <p>{t('delete.dialog.results')}</p>
          <p>{t('delete.dialog.irreversible')}</p>
        </div>
        {failure && (
          <p className="admin-form-error" role="alert">
            {failure}
          </p>
        )}
        <div className="admin-dialog-actions">
          <button type="button" className="admin-secondary-button" ref={cancel} onClick={onCancel} disabled={busy}>
            {t('delete.dialog.cancel')}
          </button>
          <button type="button" className="admin-danger-button" disabled={busy || version === null} onClick={() => version !== null && remove.mutate(version)}>
            {busy ? t('delete.dialog.submitting') : t('delete.dialog.confirm')}
          </button>
        </div>
      </section>
    </div>
  );
}
