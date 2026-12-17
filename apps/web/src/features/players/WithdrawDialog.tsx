import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { UserMinus, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { translateErrorCode } from '@/lib/i18n';
import { RpcError, isNoAnswer } from '@/lib/rpc';
import { adminRequest } from '../admin/admin-api';
import { playersListPrefix, withdrawPlayer, type AdminPlayer } from './players-api';

/** What the dialog reports to the screen: the player as the server now has him, or that he is gone. */
export type WithdrawOutcome = { kind: 'withdrawn'; player: AdminPlayer } | { kind: 'gone' };

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])';

/**
 * The withdraw confirmation (REG-007 AC1, DIV-009), a real dialog: the focus starts on the safe default, Cancel; Tab
 * stays inside; Escape closes it unless the request is on its way. The text says only what the server does now: a
 * player leaves his group and division while the groups are not locked; after the lock he stays, and his remaining
 * matches are not changed (kontumácia comes with DIV-009 AC2, #292). A lost answer keeps the dialog open: the same
 * request sent again carries the same request id, so the server withdraws him once.
 */
export function WithdrawDialog({
  player,
  onCancel,
  onDone,
}: {
  player: AdminPlayer;
  /** Closes without a change; the screen puts the focus back where it still exists. */
  onCancel: () => void;
  onDone: (outcome: WithdrawOutcome) => void;
}) {
  const { t } = useTranslation('players');
  const queryClient = useQueryClient();
  const dialog = useRef<HTMLElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [failure, setFailure] = useState<string | null>(null);

  // REG-007 AC1: the focus moves into the dialog, onto the safe default.
  useEffect(() => {
    cancel.current?.focus();
  }, []);

  const withdraw = useMutation({
    mutationFn: () => adminRequest(queryClient, () => withdrawPlayer(player.id)),
    onSuccess: (updated) => {
      // Already withdrawn by another admin is an answer too: the server returns the player, and it is the truth.
      onDone({ kind: 'withdrawn', player: updated });
    },
    onError: (error) => {
      if (isNoAnswer(error)) {
        setFailure(t('withdraw.noAnswer'));
        void queryClient.invalidateQueries({ queryKey: playersListPrefix() });
        return;
      }
      if (error instanceof RpcError && error.code === 'NOT_FOUND') {
        onDone({ kind: 'gone' });
        return;
      }
      setFailure(error instanceof RpcError ? `${t('withdraw.refused')} ${translateErrorCode(error.code)}` : t('withdraw.refused'));
    },
  });
  const busy = withdraw.isPending;

  function focusables(): HTMLElement[] {
    return dialog.current ? Array.from(dialog.current.querySelectorAll<HTMLElement>(FOCUSABLE)) : [];
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      if (!busy) onCancel();
      return;
    }
    if (event.key !== 'Tab') return;
    const items = focusables();
    if (items.length === 0) {
      event.preventDefault();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    const inside = active instanceof HTMLElement && dialog.current?.contains(active);
    if (event.shiftKey && (!inside || active === first)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (!inside || active === last)) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <div className="admin-dialog-backdrop">
      <section ref={dialog} className="admin-dialog" role="dialog" aria-modal="true" aria-labelledby="withdraw-title" aria-describedby="withdraw-text" onKeyDown={onKeyDown}>
        <header className="admin-dialog-heading">
          <UserMinus aria-hidden="true" />
          <h2 id="withdraw-title">{t('withdraw.dialog.title', { name: player.name })}</h2>
          <button type="button" className="admin-icon-button" aria-label={t('form.close')} onClick={onCancel} disabled={busy}>
            <X aria-hidden="true" />
          </button>
        </header>
        <div id="withdraw-text" className="admin-dialog-text">
          <p>{t('withdraw.dialog.unlocked')}</p>
          <p>{t('withdraw.dialog.locked')}</p>
          <p>{t('withdraw.dialog.stays')}</p>
          <p>{t('withdraw.dialog.irreversible')}</p>
        </div>
        {failure && (
          <p className="admin-form-error" role="alert">
            {failure}
          </p>
        )}
        <div className="admin-dialog-actions">
          <button type="button" className="admin-secondary-button" ref={cancel} onClick={onCancel} disabled={busy}>
            {t('withdraw.dialog.cancel')}
          </button>
          <button type="button" className="admin-danger-button" disabled={busy} onClick={() => withdraw.mutate()}>
            {busy ? t('withdraw.dialog.submitting') : t('withdraw.dialog.confirm')}
          </button>
        </div>
      </section>
    </div>
  );
}
