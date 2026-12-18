import { useEffect, useId, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Ban, Power } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { translateErrorCode } from '@/lib/i18n';
import { RpcError, isNoAnswer } from '@/lib/rpc';
import { adminRequest } from '../admin/admin-api';
import { boardKey, type BoardTable } from './board-api';
import { setTableService, type ServiceStatus } from './table-status-api';

/**
 * Taking a table out of service and back (TAB-001 item 2), on its card of the board (TAB-006 item 3). The prototype has
 * no design for it (ADR 0015): the button is the prototype's `admin-action-button`, the confirmation is the admin
 * dialog the players screen uses (`admin-dialog`). Taking a table out deals its waiting matches to other tables, so
 * it is confirmed first; putting it back changes nothing else and is not. After every answer, a refusal included, the
 * board is read again; the live table event does the same for the other admin.
 */
export function TableServiceControl({ table }: { table: BoardTable }) {
  const { t } = useTranslation('control-room');
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const out = table.status === 'out_of_service';

  const change = useMutation({
    mutationFn: (status: ServiceStatus) => adminRequest(queryClient, () => setTableService(table.id, status)),
    onMutate: () => setFailure(null),
    onSuccess: () => setConfirming(false),
    onError: (error) => {
      if (isNoAnswer(error)) {
        setFailure(t('service.noAnswer'));
        return;
      }
      setFailure(`${t('service.refused')} ${translateErrorCode(error instanceof RpcError ? error.code : 'INTERNAL_ERROR')}`);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: boardKey() }),
  });

  return (
    <div className="admin-floor-actions">
      {out ? (
        <button type="button" className="admin-action-button" disabled={change.isPending} onClick={() => change.mutate('free')}>
          <Power aria-hidden="true" />
          {change.isPending ? t('service.saving') : t('service.back')}
        </button>
      ) : (
        <button
          type="button"
          className="admin-action-button"
          disabled={change.isPending}
          onClick={() => {
            setFailure(null);
            setConfirming(true);
          }}
        >
          <Ban aria-hidden="true" />
          {t('service.out')}
        </button>
      )}
      {failure && !confirming && (
        <p className="admin-form-error" role="alert">
          {failure}
        </p>
      )}
      {confirming && (
        <OutOfServiceDialog
          label={table.label}
          busy={change.isPending}
          failure={failure}
          onCancel={() => {
            setConfirming(false);
            setFailure(null);
          }}
          onConfirm={() => change.mutate('out_of_service')}
        />
      )}
    </div>
  );
}

function OutOfServiceDialog({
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

  // The focus starts on the safe default, Cancel; while the request runs it stays on the dialog.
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
          <Ban aria-hidden="true" />
          <h2 id={`${id}-title`}>{t('service.dialog.title', { label })}</h2>
        </header>
        <div id={`${id}-text`} className="admin-dialog-text">
          <p>{t('service.dialog.queue')}</p>
          <p>{t('service.dialog.playing')}</p>
        </div>
        {failure && (
          <p className="admin-form-error" role="alert">
            {failure}
          </p>
        )}
        <div className="admin-dialog-actions">
          <button type="button" className="admin-secondary-button" ref={cancel} onClick={onCancel} disabled={busy}>
            {t('service.dialog.cancel')}
          </button>
          <button type="button" className="admin-danger-button" onClick={onConfirm} disabled={busy}>
            {busy ? t('service.saving') : t('service.dialog.confirm')}
          </button>
        </div>
      </section>
    </div>
  );
}
