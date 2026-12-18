import './exports.css';
import '../players/players.css';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleAlert, Download, FileText, Layers, Printer, Table2, Trophy } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { translateErrorCode } from '@/lib/i18n';
import { RpcError, RpcNetworkError } from '@/lib/rpc';
import { EmptyState } from '../admin/shared';
import {
  exportDivisionsKey,
  exportPlacingsKey,
  fetchDivisionFile,
  fetchExportDivisions,
  fetchMatchesCsv,
  fetchPlacingsStatus,
  placingsReady,
  saveFile,
  type DivisionFile,
  type ExportDivision,
  type ServerFile,
} from './exports-api';
import { EventDataCard } from './EventDataCard';

/** The screen's own texts for the codes an export can answer; any other code gets the shared error text. */
const SCREEN_ERRORS = ['INVALID_STATE', 'NOT_FOUND'] as const;

/** A refusal or a lost answer as Slovak text, keyed by the server's error code (never the server's prose). */
function useErrorText() {
  const { t } = useTranslation('exports-screen');
  return (error: unknown): string => {
    if (error instanceof RpcNetworkError) return t('errors.NETWORK');
    if (error instanceof RpcError) {
      const code = SCREEN_ERRORS.find((known) => known === error.code);
      return code ? t(`errors.${code}`) : translateErrorCode(error.code);
    }
    return translateErrorCode('INTERNAL_ERROR');
  };
}

/** Runs one file action at a time per card and keeps its error text, if any. */
function useFileAction() {
  const errorText = useErrorText();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (id: string, action: () => Promise<void>) => {
    setBusy(id);
    setError(null);
    try {
      await action();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(null);
    }
  };
  return { busy, error, run };
}

/**
 * The admin's exports (ADM-007) and diploma printing (ADM-008), ported from the prototype's `ExportView`
 * (admin-screens.tsx). The server builds every file from the database (the prototype built CSVs in the browser):
 * one card for the CSV of all matches, then one card per division with its placings CSV, its results PDF and its
 * diplomas. A division's files exist only once its final placings are fixed, so until then its card says so and
 * its buttons are off. The players, issues and audit CSVs of the prototype are not built (not in ADM-007; a players
 * file would hold age and sex).
 */
export function ExportsScreen() {
  const { t } = useTranslation('exports-screen');
  const queryClient = useQueryClient();
  const divisions = useQuery({
    queryKey: exportDivisionsKey(),
    queryFn: () => fetchExportDivisions(queryClient),
    retry: false,
  });

  const body = (() => {
    if (divisions.isPending) {
      return (
        <p className="exports-status" role="status">
          {t('states.loading')}
        </p>
      );
    }
    if (divisions.isError) {
      return (
        <div className="exports-status" role="alert">
          <CircleAlert aria-hidden="true" />
          <strong>{t('states.error.title')}</strong>
          <span>{t('states.error.detail')}</span>
          <button type="button" className="admin-secondary-button" onClick={() => void divisions.refetch()}>
            {t('states.error.retry')}
          </button>
        </div>
      );
    }
    if (divisions.data.length === 0) {
      return <EmptyState icon={<Layers />} title={t('states.empty.title')} detail={t('states.empty.detail')} />;
    }
    return divisions.data.map((division) => (
      <DivisionCard key={division.id} division={division} />
    ));
  })();

  return (
    <div className="admin-screen-content exports-screen">
      <div className="admin-export-note">
        <Download aria-hidden="true" />
        <span>
          <strong>{t('note.title')}</strong>
          <small>{t('note.detail')}</small>
        </span>
      </div>
      <div className="admin-export-grid">
        <MatchesCard />
        {body}
        <EventDataCard />
      </div>
    </div>
  );
}

/** ADM-007 item 1: the CSV of all matches (the prototype's "Rozpis zápasov" card). */
function MatchesCard() {
  const { t } = useTranslation('exports-screen');
  const queryClient = useQueryClient();
  const { busy, error, run } = useFileAction();
  return (
    <article className="admin-export-card">
      <div className="admin-export-icon">
        <Table2 aria-hidden="true" />
      </div>
      <span className="admin-export-type">{t('matches.type')}</span>
      <h2>{t('matches.name')}</h2>
      <p>{t('matches.description')}</p>
      {error && (
        <p className="exports-error" role="alert">
          {error}
        </p>
      )}
      <div className="exports-actions">
        <button
          type="button"
          className="admin-secondary-button"
          disabled={busy !== null}
          onClick={() => void run('matches', async () => saveFile(await fetchMatchesCsv(queryClient)))}
        >
          <Download aria-hidden="true" />
          {busy ? t('division.busy') : t('matches.download')}
        </button>
      </div>
    </article>
  );
}

/**
 * ADM-008: show the diplomas PDF the server built, in a new tab, where the browser's viewer prints it. The tab is
 * opened before the request (inside the click) so a pop-up blocker lets it through; if the browser still refuses it,
 * the file is saved instead. On a refusal the empty tab is closed again.
 */
async function openForPrinting(load: () => Promise<ServerFile>): Promise<'opened' | 'saved'> {
  const tab = window.open('', '_blank');
  let file: ServerFile;
  try {
    file = await load();
  } catch (error) {
    tab?.close();
    throw error;
  }
  if (!tab) {
    saveFile(file);
    return 'saved';
  }
  const url = URL.createObjectURL(file.blob);
  tab.location.href = url;
  // The tab keeps the document it loaded; free the bytes once it has had time to read them.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return 'opened';
}

/** One division: its placings CSV and results PDF (ADM-007 items 1 and 2) and its diplomas (ADM-008). */
function DivisionCard({ division }: { division: ExportDivision }) {
  const { t } = useTranslation('exports-screen');
  const queryClient = useQueryClient();
  const errorText = useErrorText();
  const { busy, error, run } = useFileAction();
  const [saved, setSaved] = useState(false);
  const status = useQuery({
    queryKey: exportPlacingsKey(division.id),
    queryFn: () => fetchPlacingsStatus(queryClient, division.id),
    retry: false,
  });
  const ready = placingsReady(status.data);
  const name = division.name;

  const download = (file: Exclude<DivisionFile, 'diplomas'>) =>
    run(file, async () => saveFile(await fetchDivisionFile(queryClient, division.id, file)));
  const printDiplomas = () =>
    run('diplomas', async () => {
      setSaved(false);
      const outcome = await openForPrinting(() => fetchDivisionFile(queryClient, division.id, 'diplomas'));
      setSaved(outcome === 'saved');
    });

  const state = (() => {
    if (status.isPending) {
      return <p role="status">{t('division.loading')}</p>;
    }
    if (status.isError) {
      return (
        <div className="exports-error" role="alert">
          <span>
            {t('division.statusError')} {errorText(status.error)}
          </span>
          <button type="button" className="admin-secondary-button" onClick={() => void status.refetch()}>
            {t('division.retry')}
          </button>
        </div>
      );
    }
    return ready ? <p>{t('division.ready')}</p> : <p className="exports-waiting">{t('division.waiting')}</p>;
  })();

  const disabled = !ready || busy !== null;
  return (
    <article className="admin-export-card" aria-label={name}>
      <div className="admin-export-icon">
        <Trophy aria-hidden="true" />
      </div>
      <span className="admin-export-type">{t('division.type')}</span>
      <h2>{name}</h2>
      {state}
      {ready && <p className="exports-hint">{t('division.diplomasHint')}</p>}
      {error && (
        <p className="exports-error" role="alert">
          {error}
        </p>
      )}
      {saved && (
        <p className="exports-hint" role="status">
          {t('division.diplomasSaved')}
        </p>
      )}
      <div className="exports-actions">
        <button
          type="button"
          className="admin-secondary-button"
          disabled={disabled}
          aria-label={t('division.placingsLabel', { division: name })}
          onClick={() => void download('placings')}
        >
          <Download aria-hidden="true" />
          {busy === 'placings' ? t('division.busy') : t('division.placings')}
        </button>
        <button
          type="button"
          className="admin-secondary-button"
          disabled={disabled}
          aria-label={t('division.resultsLabel', { division: name })}
          onClick={() => void download('results')}
        >
          <FileText aria-hidden="true" />
          {busy === 'results' ? t('division.busy') : t('division.results')}
        </button>
        <button
          type="button"
          className="admin-secondary-button"
          disabled={disabled}
          aria-label={t('division.diplomasLabel', { division: name })}
          onClick={() => void printDiplomas()}
        >
          <Printer aria-hidden="true" />
          {busy === 'diplomas' ? t('division.busy') : t('division.diplomas')}
        </button>
      </div>
    </article>
  );
}
