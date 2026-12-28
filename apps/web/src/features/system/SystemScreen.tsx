import '../admin/admin-dialog.css';
import '../players/players.css';
import '../exports/exports.css';
import '../setup/setup.css';
import './system.css';

import { useRef, useState, type ChangeEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { DatabaseBackup, Download, History, Upload } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { translateErrorCode } from '@/lib/i18n';
import { isUnanswered, randomRequestId, RpcError } from '@/lib/rpc';
import { EmptyState, PanelHeading } from '../admin/shared';
import { saveFile } from '../exports/exports-api';
import { SetupConfirmDialog } from '../setup/SetupConfirmDialog';
import { downloadCopy, fetchSystemStatus, importCopy, SYSTEM_KEY, type SystemStatus } from './system-api';

/** Our own server said that nothing changed (busy, too many tries); every other missing answer leaves the outcome open. */
const outcomeUnknown = (error: unknown) => isUnanswered(error) && !(error instanceof RpcError && (error.code === 'SERVER_BUSY' || error.code === 'RATE_LIMITED'));

function useErrorText() {
  const { t } = useTranslation('system');
  return (error: unknown) => (error instanceof RpcError ? translateErrorCode(error.code) : isUnanswered(error) ? t('noAnswer') : translateErrorCode('INTERNAL_ERROR'));
}

/**
 * ADM-023: "Záloha teraz" (a full copy of the database as a download), the import of such a copy, and the list of both.
 * Composed from the export screen's cards, the setup screen's confirmation and the approvals' list (ADR 0015: v0 has no
 * design for it). A file is only sent on: it is never read, shown, stored or named here.
 */
export function SystemScreen() {
  const { t } = useTranslation('system');
  const queryClient = useQueryClient();
  const status = useQuery({ queryKey: SYSTEM_KEY, queryFn: () => fetchSystemStatus(queryClient), retry: false, refetchInterval: 30_000 });

  if (status.isPending) {
    return (
      <p className="exports-status" role="status">
        {t('loading')}
      </p>
    );
  }
  if (status.isError) {
    const forbidden = status.error instanceof RpcError && status.error.status === 403;
    return (
      <div className="exports-status" role="alert">
        <span>{t(forbidden ? 'forbidden' : 'loadFailed')}</span>
        {!forbidden && (
          <button type="button" className="admin-secondary-button" onClick={() => void status.refetch()}>
            {t('retry')}
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="admin-screen-content exports-screen system-screen">
      <div className="admin-export-grid">
        <ExportCard maxImportBytes={status.data.maxImportBytes} />
        <ImportCard status={status.data} />
      </div>
      <CopyList entries={status.data.entries} />
    </div>
  );
}

function ExportCard({ maxImportBytes }: { maxImportBytes: number }) {
  const { t } = useTranslation('system');
  const queryClient = useQueryClient();
  const errorText = useErrorText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<'saved' | 'large' | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const file = await downloadCopy(queryClient);
      saveFile(file);
      setDone(file.blob.size > maxImportBytes ? 'large' : 'saved');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
      void queryClient.invalidateQueries({ queryKey: SYSTEM_KEY });
    }
  }

  return (
    <article className="admin-export-card" aria-label={t('export.name')}>
      <div className="admin-export-icon">
        <DatabaseBackup aria-hidden="true" />
      </div>
      <span className="admin-export-type">{t('export.type')}</span>
      <h2>{t('export.name')}</h2>
      <p>{t('export.description')}</p>
      <p>{t('export.privacy')}</p>
      {error && (
        <p className="exports-error" role="alert">
          {error}
        </p>
      )}
      {done && (
        <p className="exports-waiting" role="status">
          {t(done === 'large' ? 'export.large' : 'export.done')}
        </p>
      )}
      <div className="exports-actions">
        <button type="button" className="admin-secondary-button" disabled={busy} onClick={() => void run()}>
          <Download aria-hidden="true" />
          {t(busy ? 'export.busy' : 'export.action')}
        </button>
      </div>
    </article>
  );
}

/** The chosen file with the request id it is sent under until its outcome is known. */
interface Chosen {
  file: File;
  requestId: string;
}

function ImportCard({ status }: { status: SystemStatus }) {
  const { t } = useTranslation('system');
  const queryClient = useQueryClient();
  const errorText = useErrorText();
  const picker = useRef<HTMLInputElement>(null);
  const [opener, setOpener] = useState<HTMLButtonElement | null>(null);
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [typed, setTyped] = useState('');
  const [step, setStep] = useState<'copy' | 'import' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ matchesInPlay: number } | null>(null);
  /** An import whose answer was lost: only the same file may follow, under the same id, without another safety copy. */
  const [unknown, setUnknown] = useState(false);

  const blocked = status.matchesInPlay > 0 && !unknown;
  const megabytes = Math.floor(status.maxImportBytes / (1024 * 1024));

  function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setDone(null);
    setUnknown(false);
    if (file.size > status.maxImportBytes) {
      setError(translateErrorCode('BACKUP_TOO_LARGE'));
      return;
    }
    setError(null);
    setTyped('');
    setChosen({ file, requestId: randomRequestId() });
  }

  function close() {
    setChosen(null);
    setUnknown(false);
    setError(null);
  }

  async function run() {
    if (!chosen) return;
    setError(null);
    try {
      if (!unknown) {
        setStep('copy');
        try {
          saveFile(await downloadCopy(queryClient));
        } catch (err) {
          setError(`${t('import.copyFailed')} ${errorText(err)}`);
          return;
        }
      }
      setStep('import');
      const result = await importCopy(queryClient, chosen.file, chosen.requestId);
      setChosen(null);
      setUnknown(false);
      setDone(result);
      // Every answer read before is about the old data.
      void queryClient.invalidateQueries();
    } catch (err) {
      // Once an answer was lost, "busy" or "signed out" is about this repeat only: the first import may still run or be done.
      const aboutRepeat = unknown && err instanceof RpcError && (err.code === 'SERVER_BUSY' || err.code === 'RATE_LIMITED' || err.status === 401 || err.status === 403);
      if (aboutRepeat || outcomeUnknown(err)) {
        setUnknown(true);
        setError(t('import.unknown'));
      } else {
        // A refusal was stored under this id, so the next attempt needs a new one.
        setUnknown(false);
        setChosen({ ...chosen, requestId: randomRequestId() });
        setError(`${t('import.failed')} ${errorText(err)}`);
      }
    } finally {
      setStep(null);
      void queryClient.invalidateQueries({ queryKey: SYSTEM_KEY });
    }
  }

  const word = t('import.confirm.word');
  return (
    <>
      <article className="admin-export-card" aria-label={t('import.name')}>
        <div className="admin-export-icon">
          <Upload aria-hidden="true" />
        </div>
        <span className="admin-export-type">{t('import.type')}</span>
        <h2>{t('import.name')}</h2>
        <p>{t('import.description', { megabytes })}</p>
        {blocked && <p className="exports-waiting">{t('import.blocked', { count: status.matchesInPlay })}</p>}
        {!chosen && error && (
          <p className="exports-error" role="alert">
            {error}
          </p>
        )}
        {done && (
          <p className="exports-waiting" role="status">
            {t('import.done')} {done.matchesInPlay > 0 && t('import.running', { count: done.matchesInPlay })}
          </p>
        )}
        <div className="exports-actions">
          <input ref={picker} type="file" className="sr-only" tabIndex={-1} aria-label={t('import.file')} onChange={choose} />
          <button ref={setOpener} type="button" className="admin-danger-button" disabled={blocked} onClick={() => picker.current?.click()}>
            <Upload aria-hidden="true" />
            {t('import.action')}
          </button>
        </div>
      </article>
      {/* Outside the card, so the card's text rules do not reach the dialog. */}
      {chosen && (
        <SetupConfirmDialog
          idPrefix="system-import"
          title={t('import.confirm.title')}
          text={t('import.confirm.text')}
          notes={[t('import.confirm.audit'), t('import.confirm.signIn'), t('import.confirm.deleted'), t('import.confirm.copy')]}
          confirmLabel={t('import.confirm.action')}
          busyLabel={t(step === 'copy' ? 'import.confirm.busyCopy' : 'import.confirm.busyImport')}
          cancelLabel={t('import.confirm.cancel')}
          busy={step !== null}
          confirmOff={typed.trim().toLocaleUpperCase('sk') !== word}
          onCancel={close}
          onConfirm={() => void run()}
          returnTo={opener}
        >
          <label className="system-confirm-word">
            <span>{t('import.confirm.type', { word })}</span>
            <input type="text" value={typed} onChange={(event) => setTyped(event.target.value)} disabled={step !== null} autoComplete="off" autoCapitalize="characters" spellCheck={false} />
          </label>
          {error && (
            <p className="exports-error" role="alert">
              {error}
            </p>
          )}
        </SetupConfirmDialog>
      )}
    </>
  );
}

/** ADM-023 item 7: the recent exports and imports, newest first. */
function CopyList({ entries }: { entries: SystemStatus['entries'] }) {
  const { t, i18n } = useTranslation('system');
  const when = new Intl.DateTimeFormat(i18n.language || 'sk', { dateStyle: 'medium', timeStyle: 'short' });
  const megabytes = new Intl.NumberFormat(i18n.language || 'sk', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (
    <section className="admin-panel" aria-label={t('list.title')}>
      <PanelHeading eyebrow={t('list.eyebrow')} title={t('list.title')} />
      {entries.length === 0 ? (
        <EmptyState icon={<History aria-hidden="true" />} title={t('list.emptyTitle')} detail={t('list.emptyDetail')} />
      ) : (
        <ol className="admin-review-list" aria-label={t('list.title')}>
          {entries.map((entry) => (
            <li key={entry.id} className="admin-review-item">
              <div className="admin-review-person">
                <strong>{t(`list.kind.${entry.kind}`)}</strong>
                <span className="admin-review-meta">
                  <span>{when.format(new Date(entry.at))}</span>
                  {entry.sizeBytes !== null && <span>{t('list.size', { size: megabytes.format(entry.sizeBytes / (1024 * 1024)) })}</span>}
                  <span className="system-who">{entry.who}</span>
                </span>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
