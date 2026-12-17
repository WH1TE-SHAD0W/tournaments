import './lifecycle.css';

import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Play, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { RpcError, isNoAnswer, randomRequestId } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { adminRequest } from '../admin/admin-api';
import { divisionFormatsKey, fetchDivisionFormats, fetchSetup, setupKey, type SetupRecord } from './setup-api';
import { fetchTables, tablesKey } from './tables-api';
import { completeTournament, startTournament } from './lifecycle-api';
import { openDivisionCount, refusedOutcome, startMissing, type LifecycleFacts, type LifecycleKind } from './lifecycle-model';
import { formatSlovakDate } from './setup-model';
import { SetupConfirmDialog } from './SetupConfirmDialog';

/**
 * One change the screen has sent. Until its answer is read it is the attempt; a lost answer keeps it, and the only action left is to
 * send that same attempt again: same kind, same request id. The server then replays its first answer or refuses it.
 */
interface Attempt {
  kind: LifecycleKind;
  requestId: string;
}

type Notice = { tone: 'status' | 'error'; text: string } | null;

interface LifecyclePanelProps {
  /** The live record from the query cache: the status and the version are the current ones. */
  record: SetupRecord;
  /** True while another form on the page is saving; the forms share one tournament version, so they wait for each other. */
  busy: boolean;
  onPendingChange: (pending: boolean) => void;
  /** A record from the server (the change, or a re-read after a refusal); the page takes it as the details base when the details are the same. */
  onSaved: (saved: SetupRecord) => void;
}

/**
 * The tournament's lifecycle (ADM-002 item 2), at the top of the setup screen: the hero with the name, date, venue and the status in
 * Slovak, and the one action that comes next (Draft: start, Running: complete). Each action is asked first, in a dialog that names what
 * changes and warns about what is still missing; a warning never blocks the action (the server decides). Nothing moves back.
 */
export function LifecyclePanel({ record, busy, onPendingChange, onSaved }: LifecyclePanelProps) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();

  // The facts behind the warnings: the same cached answers the tables and divisions panels read, re-read when this screen opens.
  const tablesQuery = useQuery({
    queryKey: tablesKey,
    queryFn: () => adminRequest(queryClient, fetchTables),
    staleTime: 0,
    retry: false,
  });
  const divisionsQuery = useQuery({
    queryKey: divisionFormatsKey,
    queryFn: () => adminRequest(queryClient, fetchDivisionFormats),
    staleTime: 0,
    retry: false,
  });
  const facts: LifecycleFacts = {
    tables: tablesQuery.data ?? null,
    refereePinSet: record.refereePinSet,
    divisions: divisionsQuery.data ?? null,
  };

  const [sending, setSending] = useState<LifecycleKind | null>(null);
  const [asking, setAsking] = useState<LifecycleKind | null>(null);
  const [lost, setLost] = useState<Attempt | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  // The button that opened the dialog: the dialog gives the focus back to it when it closes.
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);

  // A result takes the focus, so a keyboard or screen-reader user hears it.
  useEffect(() => {
    if (notice) noticeRef.current?.focus();
  }, [notice]);

  // Reads the record again after a refusal, so the screen shows what the server has now (another admin may have moved it).
  async function reread(kind: LifecycleKind) {
    try {
      const fresh = await adminRequest(queryClient, fetchSetup);
      queryClient.setQueryData(setupKey, fresh);
      onSaved(fresh);
      const outcome = refusedOutcome(kind, fresh.status);
      setNotice({
        tone: 'error',
        text: outcome === 'alreadyDone' ? t(`setup.lifecycle.refused.${kind}AlreadyDone`) : t('setup.lifecycle.refused.changed', { status: t(`setup.lifecycle.status.${fresh.status}`) }),
      });
    } catch {
      setNeedsRefresh(true);
      setNotice({ tone: 'error', text: t('setup.lifecycle.refreshFailed') });
    }
  }

  async function run(attempt: Attempt) {
    setAsking(null);
    setNotice(null);
    setNeedsRefresh(false);
    setSending(attempt.kind);
    onPendingChange(true);
    try {
      const reply =
        attempt.kind === 'start'
          ? await adminRequest(queryClient, () => startTournament(attempt.requestId))
          : await adminRequest(queryClient, () => completeTournament(attempt.requestId));
      setLost(null);
      // The change report is not part of the record: the cache holds the tournament's state only.
      const { changes: _changes, ...saved } = reply;
      queryClient.setQueryData(setupKey, saved);
      onSaved(saved);
      setNotice({ tone: 'status', text: t(`setup.lifecycle.done.${attempt.kind}`) });
    } catch (error) {
      if (isNoAnswer(error)) {
        // The answer may be lost after the server acted: the attempt stays, and only its own retry is offered.
        setLost(attempt);
        setNotice({ tone: 'error', text: t('setup.lifecycle.unknown') });
      } else {
        setLost(null);
        if (error instanceof RpcError && error.status === 401) {
          setNotice({ tone: 'error', text: t('setup.lifecycle.session') });
        } else if (error instanceof RpcError && error.code === 'INVALID_STATE') {
          await reread(attempt.kind);
        } else {
          setNeedsRefresh(true);
          setNotice({ tone: 'error', text: error instanceof RpcError ? translateErrorCode(error.code) : t('setup.lifecycle.network') });
        }
      }
    } finally {
      setSending(null);
      onPendingChange(false);
    }
  }

  const status = record.status;
  const next: LifecycleKind | null = status === 'Draft' ? 'start' : status === 'Running' ? 'complete' : null;
  const busyAll = busy || sending !== null;

  const notes: string[] =
    asking === 'start'
      ? startMissing(facts).map((key) => t(`setup.lifecycle.missing.${key}`))
      : asking === 'complete'
        ? (() => {
            const open = openDivisionCount(facts);
            return open !== null && open > 0 ? [t('setup.lifecycle.complete.openDivisions', { count: open })] : [];
          })()
        : [];

  const dateText = formatSlovakDate(record.date);

  return (
    <section className="admin-panel admin-setup-lifecycle" aria-label={t('setup.lifecycle.title')}>
      <div className="admin-setup-hero">
        <div>
          <span className="admin-setup-overline">{t('setup.lifecycle.eyebrow')}</span>
          {/* The name is shown once on the console (the header and the details form): the hero shows the panel's title. */}
          <h2>{t('setup.lifecycle.title')}</h2>
          <p>
            {t('setup.lifecycle.place', { date: dateText, venue: record.venue })}
          </p>
        </div>
        <span className="admin-hero-status" data-status={status}>
          <i aria-hidden="true" />
          {t('setup.lifecycle.statusPill', { status: t(`setup.lifecycle.status.${status}`) })}
        </span>
      </div>

      <div className="lifecycle-state">
        {lost !== null ? (
          <button className="admin-primary-button" type="button" disabled={busyAll} onClick={() => void run(lost)}>
            <RefreshCw aria-hidden="true" />
            {sending !== null ? t('setup.lifecycle.sending') : t('setup.lifecycle.retry')}
          </button>
        ) : next !== null ? (
          <>
            <p className="admin-field-hint">{status === 'Draft' ? t('setup.lifecycle.hint.Draft') : t('setup.lifecycle.hint.Running')}</p>
            <button
              className="admin-primary-button"
              type="button"
              disabled={busyAll}
              onClick={(event) => {
                setOpener(event.currentTarget);
                setAsking(next);
              }}
            >
              <Play aria-hidden="true" />
              {t(`setup.lifecycle.button.${next}`)}
            </button>
          </>
        ) : (
          <p className="admin-field-hint">{t('setup.lifecycle.completedText')}</p>
        )}
        {needsRefresh && (
          <button
            className="admin-secondary-button"
            type="button"
            onClick={() => {
              setNeedsRefresh(false);
              setNotice(null);
              void queryClient.invalidateQueries({ queryKey: setupKey });
            }}
          >
            <RefreshCw aria-hidden="true" />
            {t('setup.refresh')}
          </button>
        )}
      </div>

      {notice && (
        <p
          ref={noticeRef}
          tabIndex={-1}
          className={notice.tone === 'status' ? 'admin-notice' : 'admin-notice admin-notice-error'}
          role={notice.tone === 'status' ? 'status' : 'alert'}
        >
          {notice.text}
        </p>
      )}

      {asking !== null && (
        <SetupConfirmDialog
          idPrefix="lifecycle-confirm"
          title={t(`setup.lifecycle.${asking}Dialog.title`)}
          text={t(`setup.lifecycle.${asking}Dialog.text`, { from: t(`setup.lifecycle.status.${asking === 'start' ? 'Draft' : 'Running'}`), to: t(`setup.lifecycle.status.${asking === 'start' ? 'Running' : 'Completed'}`) })}
          notes={notes}
          notesLabel={notes.length > 0 ? t('setup.lifecycle.missingLabel') : undefined}
          confirmLabel={t(`setup.lifecycle.${asking}Dialog.confirm`)}
          busyLabel={t('setup.lifecycle.dialog.busy')}
          cancelLabel={t('setup.lifecycle.dialog.cancel')}
          busy={sending !== null}
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            const kind = asking;
            void run({ kind, requestId: randomRequestId() });
          }}
          returnTo={opener}
        />
      )}
    </section>
  );
}
