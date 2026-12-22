import '../admin/admin-dialog.css';
import '../dashboard/dashboard.css';
import '../referee/referee.css';
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, UtensilsCrossed, X } from 'lucide-react';
import { RpcError, isNoAnswer } from '@/lib/rpc';
import { buffetKeys, confirmBuffetPlayer, fetchBuffetPlayer, receivedTime, receivedTimesText, undoBuffetPlayer, type BuffetPlayer } from './buffet-api';
import { PlayerName } from '@/components/PlayerName';

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';

type Notice = { tone: 'ok' | 'error'; text: string };

/**
 * The popup for one player (BUF-005, BUF-006), opened by a row click or a scanned QR (BUF-009): the full name, every
 * serving's time and one Confirm button that adds another serving; a player with a serving also shows an Undo of the
 * latest one, which asks a second time. Composed from the admin confirmation dialog (`admin-dialog.css`) and the referee primary button (ADR 0015).
 * The player is read again by id (BUF-007 item 1), so the popup never shows a stale state.
 */
export function BuffetPlayerDialog({
  tournamentId,
  playerId,
  onClose,
  onSessionEnded,
}: {
  tournamentId: string;
  playerId: string;
  onClose: () => void;
  onSessionEnded: () => void;
}) {
  const { t } = useTranslation('buffet');
  const queryClient = useQueryClient();
  const sheet = useRef<HTMLElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const [asking, setAsking] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const query = useQuery({
    queryKey: [...buffetKeys.all(tournamentId), 'player', playerId],
    queryFn: () => fetchBuffetPlayer(tournamentId, playerId),
    retry: false,
  });
  const player: BuffetPlayer | undefined = query.data;

  const settle = (updated: BuffetPlayer) => {
    queryClient.setQueryData([...buffetKeys.all(tournamentId), 'player', playerId], updated);
    void queryClient.invalidateQueries({ queryKey: [...buffetKeys.all(tournamentId), 'players'] });
  };
  const failed = (error: unknown) => {
    if (error instanceof RpcError && error.status === 401) return onSessionEnded();
    if (isNoAnswer(error)) {
      setNotice({ tone: 'error', text: t('dialog.noAnswer') });
      void query.refetch();
      return;
    }
    if (error instanceof RpcError && error.status === 404) return setNotice({ tone: 'error', text: t('dialog.notFound') });
    setNotice({ tone: 'error', text: t('dialog.failed') });
  };

  const confirm = useMutation({
    mutationFn: () => confirmBuffetPlayer(tournamentId, playerId),
    onSuccess: (updated) => {
      settle(updated);
      // The time of this confirm: the newest serving added since the popup last read the player (another volunteer's
      // confirm a moment later would otherwise show their time).
      const before = new Set(player?.receivedTimes ?? []);
      const mine = updated.receivedTimes.find((iso) => !before.has(iso)) ?? updated.receivedAt;
      setNotice({ tone: 'ok', text: t('dialog.confirmed', { time: receivedTime(mine) }) });
    },
    onError: failed,
  });
  const undo = useMutation({
    mutationFn: () => undoBuffetPlayer(tournamentId, playerId),
    onSuccess: (updated) => {
      setAsking(false);
      settle(updated);
      setNotice({ tone: 'ok', text: t('dialog.undone') });
    },
    onError: (error) => {
      setAsking(false);
      if (error instanceof RpcError && error.status === 404) {
        // Nothing left to undo (another volunteer undid it a moment before): show the player as they are now.
        void query.refetch().then((fresh) => {
          if (fresh.data) settle(fresh.data);
          setNotice({ tone: 'error', text: fresh.data ? t('dialog.undoNothing') : t('dialog.notFound') });
        });
        return;
      }
      failed(error);
    },
  });
  const busy = confirm.isPending || undo.isPending;

  useEffect(() => {
    if (query.isError && query.error instanceof RpcError && query.error.status === 401) onSessionEnded();
  }, [query.isError, query.error, onSessionEnded]);

  // Focus: onto Close when the popup opens, back onto the row (or scan button) that opened it when it closes.
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButton.current?.focus();
    return () => {
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  // A finished action replaces the button that had the focus (Confirm becomes Undo, and so on): keep the focus inside.
  useEffect(() => {
    if (busy) return;
    const sheetEl = sheet.current;
    if (!sheetEl || sheetEl.contains(document.activeElement)) return;
    (sheetEl.querySelector<HTMLElement>('.admin-dialog-actions button:not([disabled])') ?? sheetEl).focus();
  }, [busy, player?.receivedTimes.length, asking]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!busy) onClose();
        return;
      }
      if (event.key !== 'Tab' || !sheet.current) return;
      const items = Array.from(sheet.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const outside = !(document.activeElement instanceof Node) || !sheet.current.contains(document.activeElement);
      if (outside) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const notFound = query.isError && query.error instanceof RpcError && query.error.status === 404;

  return (
    <div className="admin-dialog-backdrop" onClick={(event) => event.target === event.currentTarget && !busy && onClose()}>
      <section ref={sheet} role="dialog" aria-modal="true" aria-labelledby="buffet-dialog-title" className="admin-dialog" tabIndex={-1}>
        <div className="admin-dialog-heading">
          <UtensilsCrossed aria-hidden="true" style={{ color: 'var(--primary)' }} />
          <h2 id="buffet-dialog-title">{player ? <PlayerName player={player} /> : t('dialog.title')}</h2>
          <button ref={closeButton} type="button" className="icon-button grid min-h-11 min-w-11 place-items-center" aria-label={t('dialog.close')} onClick={onClose} disabled={busy}>
            <X aria-hidden="true" />
          </button>
        </div>

        <div className="admin-dialog-text">
          {query.isPending && <p role="status">{t('table.loading')}</p>}
          {notFound && <p role="alert">{t('dialog.notFound')}</p>}
          {player && (
            <p data-received={player.received}>
              {player.received ? t('dialog.stateReceived', { times: receivedTimesText(player.receivedTimes) }) : t('dialog.stateNotReceived')}
            </p>
          )}
          {notice && (
            <p role={notice.tone === 'error' ? 'alert' : 'status'} className={notice.tone === 'error' ? 'admin-form-error' : 'font-semibold text-foreground'}>
              {notice.text}
            </p>
          )}
          {asking && <p className="font-semibold text-foreground">{t('dialog.undoAsk', { time: receivedTime(player?.receivedAt ?? null) })}</p>}
        </div>

        {player && (
          <div className="admin-dialog-actions">
            {!asking && (
              <button type="button" className="ref-primary-button" onClick={() => { setNotice(null); confirm.mutate(); }} disabled={busy}>
                <CheckCircle2 aria-hidden="true" />{' '}
                {confirm.isPending ? t('dialog.confirming') : player.received ? t('dialog.confirmAgain') : t('dialog.confirm')}
              </button>
            )}
            {player.received && !asking && (
              <button type="button" className="outline-action" onClick={() => { setNotice(null); setAsking(true); }} disabled={busy}>
                {t('dialog.undo')}
              </button>
            )}
            {player.received && asking && (
              <>
                <button type="button" className="outline-action" onClick={() => setAsking(false)} disabled={busy}>
                  {t('dialog.close')}
                </button>
                <button type="button" className="ref-primary-button" onClick={() => undo.mutate()} disabled={busy}>
                  {undo.isPending ? t('dialog.undoing') : t('dialog.undoYes')}
                </button>
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
