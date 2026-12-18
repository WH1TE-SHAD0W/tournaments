import { useEffect, useId, useRef, useState } from 'react';
import '../admin/admin-dialog.css';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Hand } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { RpcError, isNoAnswer, randomRequestId } from '@/lib/rpc';
import { adminRequest } from '../admin/admin-api';
import { boardKey, type BoardMatch } from './board-api';
import { takeOverMatchAsAdmin } from './admin-takeover-api';

/**
 * The admin takes over the match in play at a table (SCO-004 AC3, TAB-006 item 3), from its card on the board. The
 * takeover frees the phone that holds the match: its next tap is refused, and the lock moves to this console's id for
 * this takeover, so a referee takes the match over again with the usual confirmation. The server needs no confirmation
 * for an admin, but the board asks once, because the referee's phone stops at once. The design is pending (ADR 0015):
 * the button is the board's `admin-action-button`, the question is the admin dialog that the table service control
 * uses. The board is read again after every answer, a refusal included.
 */
export function MatchTakeoverControl({ match, label }: { match: BoardMatch; label: string }) {
  const { t } = useTranslation('control-room');
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  // The console's id for this takeover, new on every open: a repeat after no answer sends the same body, so the server
  // answers the first try; a second takeover within two minutes must not come from the holder itself.
  const [deviceId, setDeviceId] = useState('');

  const takeover = useMutation({
    mutationFn: () => adminRequest(queryClient, () => takeOverMatchAsAdmin(match.matchId, match.version, deviceId)),
    onMutate: () => setFailure(null),
    onSuccess: () => {
      setConfirming(false);
      setFailure(null);
    },
    onError: (error) => {
      if (isNoAnswer(error)) {
        setFailure(t('takeover.noAnswer'));
        return;
      }
      if (error instanceof RpcError && error.code === 'STALE_VERSION') {
        setFailure(t('takeover.stale'));
        return;
      }
      if (error instanceof RpcError && (error.code === 'INVALID_STATE' || error.code === 'NOT_FOUND')) {
        setFailure(t('takeover.notPossible'));
        return;
      }
      setFailure(t('takeover.refused'));
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: boardKey() });
    },
  });

  return (
    <div className="admin-floor-actions">
      <button
        type="button"
        className="admin-action-button"
        disabled={takeover.isPending}
        onClick={() => {
          setDeviceId(`console-${randomRequestId()}`);
          setFailure(null);
          setConfirming(true);
        }}
      >
        <Hand aria-hidden="true" />
        {t('takeover.open')}
      </button>
      {confirming && (
        <TakeoverDialog
          label={label}
          busy={takeover.isPending}
          failure={failure}
          onCancel={() => {
            setConfirming(false);
            setFailure(null);
          }}
          onConfirm={() => takeover.mutate()}
        />
      )}
    </div>
  );
}

function TakeoverDialog({
  label,
  busy,
  failure,
  onCancel,
  onConfirm,
}: {
  label: string;
  busy: boolean;
  failure: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation('control-room');
  const cancel = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLElement>(null);
  const id = useId();

  // The focus starts on the safe default, Zrušiť; while the request runs it stays on the dialog.
  useEffect(() => {
    if (busy) dialog.current?.focus();
    else cancel.current?.focus();
  }, [busy]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault();
        onCancel();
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
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-text`}
      >
        <header className="admin-dialog-heading">
          <Hand aria-hidden="true" />
          <h2 id={`${id}-title`}>{t('takeover.dialog.title', { label })}</h2>
        </header>
        <div id={`${id}-text`} className="admin-dialog-text">
          <p>{t('takeover.dialog.phone')}</p>
          <p>{t('takeover.dialog.score')}</p>
        </div>
        {failure && (
          <p className="admin-form-error" role="alert">
            {failure}
          </p>
        )}
        <div className="admin-dialog-actions">
          <button type="button" className="admin-secondary-button" ref={cancel} onClick={onCancel} disabled={busy}>
            {t('takeover.dialog.cancel')}
          </button>
          <button type="button" className="admin-danger-button" onClick={onConfirm} disabled={busy}>
            {busy ? t('takeover.saving') : t('takeover.dialog.confirm')}
          </button>
        </div>
      </section>
    </div>
  );
}
