import { playerNameText } from '@/lib/player-name';
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { UserMinus, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { translateErrorCode } from '@/lib/i18n';
import { RpcError, isNoAnswer } from '@/lib/rpc';
import { adminRequest } from '../admin/admin-api';
import { withdrawPlayer, type AdminPlayer, type WithdrawAnswer } from './players-api';

type WithdrawCounts = Omit<WithdrawAnswer, 'player'>;

/** What the dialog reports to the screen: the player as the server now has him, or that he is no longer in the tournament. */
export type WithdrawOutcome = { kind: 'withdrawn'; player: AdminPlayer; counts: WithdrawCounts } | { kind: 'gone' };

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])';

/**
 * An answer that does not say whether the withdrawal was saved: no answer at all, a request with the same id still
 * running (REQUEST_IN_PROGRESS), a conflict of ids (CONFLICT), or a gateway failure (520 and above). The text must not
 * say that nothing changed then.
 */
function outcomeUnknown(error: unknown): boolean {
  if (isNoAnswer(error)) return true;
  if (!(error instanceof RpcError)) return false;
  return error.code === 'REQUEST_IN_PROGRESS' || error.code === 'CONFLICT' || error.status >= 520;
}

/**
 * The withdraw confirmation (REG-007 AC1, DIV-009), a real dialog. The focus starts on the safe default, Cancel. Tab and
 * Shift+Tab stay inside, also when the focus has fallen out (a disabled button); Escape closes it unless the request is
 * on its way. The text says what the server does: a player leaves his group and division while the groups are not
 * locked; after the lock he stays, his unplayed matches are walked over to the opponents, and a match being played is
 * finished by the referee. Every failure reads the lists again. A lost or unknown answer keeps the dialog open: the same request sent again
 * carries the same request id, so the server withdraws him once.
 */
export function WithdrawDialog({
  player,
  onCancel,
  onDone,
  onRefresh,
}: {
  player: AdminPlayer;
  /** Closes without a change; the screen puts the focus back where it still exists. */
  onCancel: () => void;
  onDone: (outcome: WithdrawOutcome) => void;
  /** Reads the players, divisions and groups again: after every failure, since the answer may have been saved. */
  onRefresh: () => void;
}) {
  const { t } = useTranslation('players');
  const queryClient = useQueryClient();
  const dialog = useRef<HTMLElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [failure, setFailure] = useState<string | null>(null);
  /** Set by a failed answer: once the request is over, the focus goes back onto a dialog button. */
  const failedNow = useRef(false);

  const withdraw = useMutation({
    mutationFn: () => adminRequest(queryClient, () => withdrawPlayer(player.id)),
    onSuccess: (answer) => {
      // Already withdrawn by another admin is an answer too: the server returns the player, and it is the truth.
      const { player: updated, ...counts } = answer;
      onDone({ kind: 'withdrawn', player: updated, counts });
    },
    onError: (error) => {
      failedNow.current = true;
      onRefresh();
      if (outcomeUnknown(error)) {
        setFailure(t('withdraw.noAnswer'));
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
  // A player who waits was never in the pool: the text says so instead of describing a group and a division he does not have.
  const waiting = player.status === 'pending' || player.status === 'waitlist';

  // REG-007 AC1: the focus moves into the dialog, onto the safe default.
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

  // Escape and Tab are read at the document, like the referee's action sheet: the focus can be on the body while a
  // request runs, and Tab must still stay in the dialog then.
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
      <section ref={dialog} tabIndex={-1} className="admin-dialog" role="dialog" aria-modal="true" aria-labelledby="withdraw-title" aria-describedby="withdraw-text">
        <header className="admin-dialog-heading">
          <UserMinus aria-hidden="true" />
          <h2 id="withdraw-title">{waiting ? t('withdraw.refuse.title', { name: playerNameText(player) }) : t('withdraw.dialog.title', { name: playerNameText(player) })}</h2>
          <button type="button" className="admin-icon-button" aria-label={t('form.close')} onClick={onCancel} disabled={busy}>
            <X aria-hidden="true" />
          </button>
        </header>
        <div id="withdraw-text" className="admin-dialog-text">
          {waiting ? (
            <>
              <p>{t('withdraw.refuse.text')}</p>
              <p>{t('withdraw.refuse.stays')}</p>
            </>
          ) : (
            <>
              <p>{t('withdraw.dialog.unlocked')}</p>
              <p>{t('withdraw.dialog.locked')}</p>
              <p>{t('withdraw.dialog.stays')}</p>
            </>
          )}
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
            {waiting ? (busy ? t('withdraw.refuse.submitting') : t('withdraw.refuse.confirm')) : busy ? t('withdraw.dialog.submitting') : t('withdraw.dialog.confirm')}
          </button>
        </div>
      </section>
    </div>
  );
}
