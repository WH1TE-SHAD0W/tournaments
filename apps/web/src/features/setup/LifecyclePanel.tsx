import './lifecycle.css';

import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Play, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { RpcError, isUnanswered, randomRequestId } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { adminRequest } from '../admin/admin-api';
import { fetchDivisionFormats, fetchSetup, setupKey, type SetupRecord } from './setup-api';
import { fetchTables } from './tables-api';
import { completeTournament, startTournament } from './lifecycle-api';
import {
  SOURCE_STATUS,
  TARGET_STATUS,
  openDivisionCount,
  refusedOutcome,
  startMissing,
  uncheckedFacts,
  type LifecycleFacts,
  type LifecycleKind,
  type LifecycleStatus,
  type UncheckedFact,
} from './lifecycle-model';
import { MIN_TABLES } from './tables-model';
import { formatSlovakDate } from './setup-model';
import { SetupConfirmDialog } from './SetupConfirmDialog';
import { PanelNotice } from './PanelNotice';
import { useKeepFocus, usePanelNotice } from './panel-notice';

/**
 * One change the screen has sent. Until its answer is read it is the attempt; a lost answer keeps it, and the only action left is to
 * send that same attempt again: same kind, same request id. The server then replays its first answer or refuses it.
 */
interface Attempt {
  kind: LifecycleKind;
  requestId: string;
}


interface LifecyclePanelProps {
  /** The live record from the query cache: the status and the version are the current ones. */
  record: SetupRecord;
  /** True while another form on the page is saving; the forms share one tournament version, so they wait for each other. */
  busy: boolean;
  onPendingChange: (pending: boolean) => void;
  /** A record from the server (the change, or a re-read after a refusal); the page takes it as the details base when the details are the same. */
  onSaved: (saved: SetupRecord) => void;
}

/** Nothing read yet: every fact is `null`, so no warning is shown until a check has answered. */
const NOT_READ: LifecycleFacts = { tables: null, refereePinSet: null, divisions: null };

/** A status name in running text: quoted, as „Prebieha“. */
const quoted = (name: string) => `„${name}“`;

/**
 * The tournament's lifecycle (ADM-002 item 2), at the top of the setup screen: the place (date and venue) and the status in Slovak,
 * and the one action that comes next (Draft: start, Running: complete). Each action is asked first, in a dialog that names what
 * changes; the dialog reads the facts for its warnings again each time it opens, and says what could not be checked. A warning never
 * blocks the action (the server decides). Nothing moves back.
 */
export function LifecyclePanel({ record, busy, onPendingChange, onSaved }: LifecyclePanelProps) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();

  const [facts, setFacts] = useState<LifecycleFacts>(NOT_READ);
  const [checking, setChecking] = useState(false);
  // Each check gets a number: an answer that comes after a newer check (or after a cancel) is not written.
  const checkRun = useRef(0);

  const [sending, setSending] = useState<LifecycleKind | null>(null);
  const [asking, setAsking] = useState<LifecycleKind | null>(null);
  const [lost, setLost] = useState<Attempt | null>(null);
  const [notice, setNotice] = usePanelNotice();
  const [needsRefresh, setNeedsRefresh] = useState(false);
  // The button that opened the dialog: the dialog gives the focus back to it when it closes.
  const [opener, setOpener] = useState<HTMLElement | null>(null);
  const actionRef = useRef<HTMLButtonElement>(null);
  const stateRef = useRef<HTMLDivElement>(null);

  // After the last step there is no button left: the state line takes the focus.
  useKeepFocus(asking !== null || sending !== null, actionRef, stateRef);

  function refusalText(kind: LifecycleKind, status: LifecycleStatus): string {
    return refusedOutcome(kind, status) === 'alreadyDone'
      ? t(`setup.lifecycle.refused.${kind}AlreadyDone`)
      : t('setup.lifecycle.refused.changed', { status: quoted(t(`setup.lifecycle.status.${status}`)) });
  }

  function doneText(kind: LifecycleKind): string {
    return t(`setup.lifecycle.done.${kind}`);
  }

  // Reads the record again after a refusal, so the screen shows what the server has now (another admin may have moved it).
  async function reread(kind: LifecycleKind) {
    try {
      const fresh = await adminRequest(queryClient, fetchSetup);
      queryClient.setQueryData(setupKey, fresh);
      onSaved(fresh);
      setNotice({ tone: 'error', text: refusalText(kind, fresh.status) });
    } catch {
      setNeedsRefresh(true);
      setNotice({ tone: 'error', text: t('setup.lifecycle.refreshFailed') });
    }
  }

  // After a retry the first answer is replayed by the server, and it may be older than the record now: the record is read again
  // and that is what the screen shows. The replayed change itself is known to have happened.
  async function readAfterRetry(kind: LifecycleKind) {
    try {
      const fresh = await adminRequest(queryClient, fetchSetup);
      queryClient.setQueryData(setupKey, fresh);
      onSaved(fresh);
      setNotice(
        fresh.status === TARGET_STATUS[kind]
          ? { tone: 'status', text: doneText(kind) }
          : { tone: 'error', text: t('setup.lifecycle.retried.moved', { status: quoted(t(`setup.lifecycle.status.${fresh.status}`)) }) },
      );
    } catch {
      setNeedsRefresh(true);
      setNotice({ tone: 'error', text: t('setup.lifecycle.refreshFailed') });
    }
  }

  /**
   * Reads what the warnings need, again, each time the dialog opens: the tables, the divisions and the tournament record. A read
   * that fails is named in the dialog; the admin may still confirm. A record whose status is no longer the one the dialog asks
   * about closes the dialog and says what the status is now.
   */
  async function checkFacts(kind: LifecycleKind) {
    const run = ++checkRun.current;
    setChecking(true);
    setFacts(NOT_READ);
    const [tables, divisions, setup] = await Promise.allSettled([
      adminRequest(queryClient, fetchTables),
      adminRequest(queryClient, fetchDivisionFormats),
      adminRequest(queryClient, fetchSetup),
    ]);
    if (run !== checkRun.current) return;
    const readValue = <T,>(result: PromiseSettledResult<T>): T | null => (result.status === 'fulfilled' ? result.value : null);
    const freshSetup = readValue(setup);
    setFacts({ tables: readValue(tables), divisions: readValue(divisions), refereePinSet: freshSetup ? freshSetup.refereePinSet : null });
    setChecking(false);
    if (freshSetup) {
      queryClient.setQueryData(setupKey, freshSetup);
      if (freshSetup.status !== SOURCE_STATUS[kind]) {
        setAsking(null);
        setNotice({ tone: 'error', text: refusalText(kind, freshSetup.status) });
      }
    }
  }

  /** What a read that failed means for the warnings: named, so the admin knows which facts are not checked. */
  function uncheckedLine(fact: UncheckedFact): string {
    if (fact === 'tables') return t('setup.lifecycle.unchecked.tables');
    if (fact === 'divisions') return t('setup.lifecycle.unchecked.divisions');
    return t('setup.lifecycle.unchecked.setup');
  }

  function ask(kind: LifecycleKind, button: HTMLElement) {
    setOpener(button);
    setAsking(kind);
    void checkFacts(kind);
  }

  async function run(attempt: Attempt, retrying: boolean) {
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
      if (retrying) {
        // A replayed answer is never written: it is the first one, and the record may have moved on since.
        await readAfterRetry(attempt.kind);
      } else {
        // The change report is not part of the record: the cache holds the tournament's state only.
        const { changes: _changes, ...saved } = reply;
        queryClient.setQueryData(setupKey, saved);
        void queryClient.invalidateQueries({ queryKey: setupKey });
        onSaved(saved);
        setNotice({ tone: 'status', text: doneText(attempt.kind) });
      }
    } catch (error) {
      if (isUnanswered(error)) {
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
  // The start or complete check found the tournament already completed: its button goes after the dialog gave the focus back.
  useKeepFocus(!(next === null && notice !== null), actionRef, stateRef);

  const notes: string[] =
    asking === 'start'
      ? startMissing(facts).map((missing) =>
          missing.key === 'tables' ? t('setup.lifecycle.missing.tables', { count: missing.count, min: MIN_TABLES }) : t(`setup.lifecycle.missing.${missing.key}`),
        )
      : asking === 'complete'
        ? (() => {
            const open = openDivisionCount(facts);
            return open !== null && open > 0 ? [t('setup.lifecycle.complete.openDivisions', { count: open })] : [];
          })()
        : [];
  const unchecked = asking === null ? [] : uncheckedFacts(facts, asking);

  const dateText = formatSlovakDate(record.date);

  return (
    <section className="admin-panel admin-setup-lifecycle" aria-label={t('setup.lifecycle.title')}>
      <div className="admin-setup-hero">
        <div>
          <span className="admin-setup-overline">{t('setup.lifecycle.eyebrow')}</span>
          {/* The name is shown once on the console (the header and the details form): the hero shows the panel's title. */}
          <h2>{t('setup.lifecycle.title')}</h2>
          <p>{t('setup.lifecycle.place', { date: dateText, venue: record.venue })}</p>
        </div>
        <span className="admin-hero-status" data-status={status}>
          <i aria-hidden="true" />
          {t('setup.lifecycle.statusPill', { status: t(`setup.lifecycle.status.${status}`) })}
        </span>
      </div>

      <div className="lifecycle-state" ref={stateRef} tabIndex={-1}>
        {lost !== null ? (
          <button ref={actionRef} className="admin-primary-button" type="button" disabled={busyAll} onClick={() => void run(lost, true)}>
            <RefreshCw aria-hidden="true" />
            {sending !== null ? t('setup.lifecycle.sending') : t('setup.lifecycle.retry')}
          </button>
        ) : next !== null ? (
          <>
            <p className="admin-field-hint">{status === 'Draft' ? t('setup.lifecycle.hint.Draft') : t('setup.lifecycle.hint.Running')}</p>
            <button
              ref={actionRef}
              className="admin-primary-button"
              type="button"
              disabled={busyAll}
              onClick={(event) => ask(next, event.currentTarget)}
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
              // The button is gone now: the focus goes to the state it was in, not to the page's top.
              stateRef.current?.focus();
            }}
          >
            <RefreshCw aria-hidden="true" />
            {t('setup.refresh')}
          </button>
        )}
      </div>

      <PanelNotice notice={notice} onDone={() => setNotice(null)} />

      {asking !== null && (
        <SetupConfirmDialog
          idPrefix="lifecycle-confirm"
          title={t(`setup.lifecycle.${asking}Dialog.title`)}
          text={t(`setup.lifecycle.${asking}Dialog.text`, {
            from: quoted(t(`setup.lifecycle.status.${asking === 'start' ? 'Draft' : 'Running'}`)),
            to: quoted(t(`setup.lifecycle.status.${asking === 'start' ? 'Running' : 'Completed'}`)),
          })}
          notes={notes}
          notesLabel={notes.length > 0 ? t('setup.lifecycle.missingLabel') : undefined}
          confirmLabel={t(`setup.lifecycle.${asking}Dialog.confirm`)}
          confirmOff={checking}
          busyLabel={t('setup.lifecycle.dialog.busy')}
          cancelLabel={t('setup.lifecycle.dialog.cancel')}
          busy={sending !== null}
          onCancel={() => {
            checkRun.current += 1;
            setChecking(false);
            setAsking(null);
          }}
          onConfirm={() => void run({ kind: asking, requestId: randomRequestId() }, false)}
          returnTo={opener}
        >
          {checking ? (
            <p className="setup-confirm-checking" role="status">
              {t('setup.lifecycle.checking')}
            </p>
          ) : (
            unchecked.length > 0 && (
              <div className="setup-confirm-unchecked">
                <p role="alert">{unchecked.map(uncheckedLine).join(' ')}</p>
                <p>{t('setup.lifecycle.checkMayConfirm')}</p>
                <button className="admin-secondary-button" type="button" onClick={() => void checkFacts(asking)}>
                  <RefreshCw aria-hidden="true" />
                  {t('setup.lifecycle.checkRetry')}
                </button>
              </div>
            )
          )}
        </SetupConfirmDialog>
      )}
    </section>
  );
}
