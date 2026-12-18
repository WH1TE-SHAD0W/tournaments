import '../admin/admin-dialog.css';

import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { translateErrorCode } from '@/lib/i18n';
import { RpcError, isNoAnswer } from '@/lib/rpc';
import { adminRequest } from '../admin/admin-api';
import {
  eventDataKey,
  fetchEventDataStatus,
  removeEventData,
  type EventDataRemoval,
} from './event-data-api';

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])';

/** An answer that does not say whether the removal was saved (as in the delete dialog): the text must not say nothing changed. */
function outcomeUnknown(error: unknown): boolean {
  if (isNoAnswer(error)) return true;
  if (!(error instanceof RpcError)) return false;
  return error.code === 'REQUEST_IN_PROGRESS' || error.code === 'CONFLICT' || error.status >= 520;
}

/**
 * PRV-003 item 1: the card that offers removing every player's age, sex, phone and email after the event, composed
 * from the export cards of this screen and the delete dialog of the players screen (ADR 0015: v0 has no design for it).
 * The card says whether the action is offered (the tournament and all its divisions completed) and how many players
 * still hold those data; its button opens the confirmation, and only the confirmation sends the request.
 */
export function EventDataCard() {
  const { t } = useTranslation('exports-screen');
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState<EventDataRemoval | null>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const status = useQuery({
    queryKey: eventDataKey(),
    queryFn: () => fetchEventDataStatus(queryClient),
    retry: false,
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: eventDataKey() });

  const state = (() => {
    if (status.isPending) return <p role="status">{t('eventData.loading')}</p>;
    if (status.isError) {
      return (
        <div className="exports-error" role="alert">
          <span>{t('eventData.statusError')}</span>
          <button
            type="button"
            className="admin-secondary-button"
            onClick={() => void status.refetch()}
          >
            {t('eventData.retry')}
          </button>
        </div>
      );
    }
    const { reason, playersWithData } = status.data;
    if (reason !== null)
      return <p className="exports-waiting">{t(`eventData.blocked.${reason}`)}</p>;
    if (playersWithData === 0) return <p>{t('eventData.none')}</p>;
    return <p>{t('eventData.count', { count: playersWithData })}</p>;
  })();

  const offered = status.data?.available === true && status.data.playersWithData > 0;
  return (
    <>
      <article className="admin-export-card" aria-label={t('eventData.name')}>
        <div className="admin-export-icon">
          <ShieldCheck aria-hidden="true" />
        </div>
        <span className="admin-export-type">{t('eventData.type')}</span>
        <h2>{t('eventData.name')}</h2>
        <p>{t('eventData.description')}</p>
        {state}
        {done && (
          <p className="exports-hint" role="status">
            {t('eventData.done', { count: done.players })}
          </p>
        )}
        <div className="exports-actions">
          <button
            ref={opener}
            type="button"
            className="admin-danger-button"
            disabled={!offered}
            onClick={() => {
              setDone(null);
              setConfirming(true);
            }}
          >
            <Trash2 aria-hidden="true" />
            {t('eventData.open')}
          </button>
        </div>
      </article>
      {/* Outside the card, so the card's heading and text rules do not reach the dialog. */}
      {confirming && (
        <RemoveDialog
          onCancel={() => {
            setConfirming(false);
            opener.current?.focus();
          }}
          onDone={(answer) => {
            setConfirming(false);
            setDone(answer);
            refresh();
          }}
          onRefresh={refresh}
        />
      )}
    </>
  );
}

/**
 * The confirmation (PRV-003 item 1), composed from the delete dialog: it says what goes, what stays and that it cannot
 * be undone; the focus starts on Cancel, Tab stays inside, Escape closes it unless the request is on its way. A failure
 * keeps it open with the reason and reads the state again, since the answer may have been saved.
 */
function RemoveDialog({
  onCancel,
  onDone,
  onRefresh,
}: {
  onCancel: () => void;
  onDone: (answer: EventDataRemoval) => void;
  onRefresh: () => void;
}) {
  const { t } = useTranslation('exports-screen');
  const queryClient = useQueryClient();
  const dialog = useRef<HTMLElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const failedNow = useRef(false);

  const remove = useMutation({
    mutationFn: () => adminRequest(queryClient, () => removeEventData()),
    onSuccess: onDone,
    onError: (error) => {
      failedNow.current = true;
      onRefresh();
      if (outcomeUnknown(error)) {
        setFailure(t('eventData.dialog.noAnswer'));
        return;
      }
      const reason =
        error instanceof RpcError
          ? error.code === 'INVALID_STATE'
            ? t('eventData.dialog.errors.INVALID_STATE')
            : translateErrorCode(error.code)
          : translateErrorCode('INTERNAL_ERROR');
      setFailure(`${t('eventData.dialog.refused')} ${reason}`);
    },
  });
  const busy = remove.isPending;

  useEffect(() => {
    cancel.current?.focus();
  }, []);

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
      <section
        ref={dialog}
        tabIndex={-1}
        className="admin-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="event-data-title"
        aria-describedby="event-data-text"
      >
        <header className="admin-dialog-heading">
          <Trash2 aria-hidden="true" />
          <h2 id="event-data-title">{t('eventData.dialog.title')}</h2>
          <button
            type="button"
            className="admin-icon-button"
            aria-label={t('eventData.dialog.close')}
            onClick={onCancel}
            disabled={busy}
          >
            <X aria-hidden="true" />
          </button>
        </header>
        <div id="event-data-text" className="admin-dialog-text">
          <p>{t('eventData.dialog.what')}</p>
          <p>{t('eventData.dialog.stays')}</p>
          <p>{t('eventData.dialog.irreversible')}</p>
        </div>
        {failure && (
          <p className="admin-form-error" role="alert">
            {failure}
          </p>
        )}
        <div className="admin-dialog-actions">
          <button
            type="button"
            className="admin-secondary-button"
            ref={cancel}
            onClick={onCancel}
            disabled={busy}
          >
            {t('eventData.dialog.cancel')}
          </button>
          <button
            type="button"
            className="admin-danger-button"
            disabled={busy}
            onClick={() => remove.mutate()}
          >
            {busy ? t('eventData.dialog.submitting') : t('eventData.dialog.confirm')}
          </button>
        </div>
      </section>
    </div>
  );
}
