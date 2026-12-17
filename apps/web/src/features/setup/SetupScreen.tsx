import './setup.css';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, CircleAlert, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { RpcError } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { adminKey, adminRequest } from '../admin/admin-api';
import { EmptyState, PanelHeading } from '../admin/shared';
import { fetchSetup, saveSetup, setupKey } from './setup-api';
import { checkSetupForm, formatSlovakDate, isSameDetails, trimmedDetails, type SetupDetails, type SetupProblem } from './setup-model';

type Notice = { tone: 'status' | 'error' | 'stale'; text: string } | null;

function toForm(record: SetupDetails): SetupDetails {
  return { name: record.name, venue: record.venue, date: record.date };
}

/**
 * The admin tournament details (ADM-002 AC1), ported from the prototype's `SetupView`: the "Nastavenie turnaja"
 * panel with name, venue and date. The other parts of that view belong to other requirements and are not here.
 */
export function SetupScreen() {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();

  const setupQuery = useQuery({
    queryKey: setupKey,
    queryFn: () => adminRequest(queryClient, fetchSetup),
    retry: false,
  });
  const record = setupQuery.data;

  // The form shows the answer until the admin types or saves; from then on it keeps its own values, so a reload of
  // the answer (a second admin's change, a focus refresh) never replaces an edit in progress.
  const [edits, setEdits] = useState<SetupDetails | null>(null);
  const form = edits ?? (record ? toForm(record) : null);
  const [problem, setProblem] = useState<SetupProblem | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  // A new result (saved, unchanged, refused) takes the focus, so a keyboard or screen-reader user hears it.
  useEffect(() => {
    if (notice) noticeRef.current?.focus();
  }, [notice]);

  /** The text of a failed save: a network failure has its own text, a server error is translated from its code. */
  const failureText = (error: unknown): string =>
    error instanceof RpcError ? translateErrorCode(error.code) : t('setup.error.network');

  // The save writes the cache itself, so the header and this screen get the saved details even if the admin has left
  // the screen while the request was running.
  const saveMutation = useMutation({
    mutationFn: async (input: { details: SetupDetails; expectedVersion: string }) => {
      const saved = await adminRequest(queryClient, () => saveSetup(input.details, input.expectedVersion));
      queryClient.setQueryData(setupKey, saved);
      void queryClient.invalidateQueries({ queryKey: adminKey('tournament') });
      return saved;
    },
    onSuccess: (saved) => {
      setEdits(toForm(saved));
      setNotice({ tone: 'status', text: t('setup.saved') });
    },
    onError: async (error, input) => {
      // The answer may have been lost after the server saved: the current details decide what the screen says.
      const current = (await setupQuery.refetch()).data;
      if (current && isSameDetails(current, input.details)) {
        setEdits(toForm(current));
        setNotice({ tone: 'status', text: t('setup.saved') });
      } else if (error instanceof RpcError && error.code === 'STALE_VERSION') {
        setNotice({ tone: 'stale', text: t('setup.stale') });
      } else {
        setNotice({ tone: 'error', text: failureText(error) });
      }
    },
  });

  const saving = saveMutation.isPending;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (form === null || record === undefined || saving) return;
    const found = checkSetupForm(form);
    setProblem(found);
    if (found) return;
    const details = trimmedDetails(form);
    if (isSameDetails(details, record)) {
      setNotice({ tone: 'status', text: t('setup.unchanged') });
      return;
    }
    setNotice(null);
    saveMutation.mutate({ details, expectedVersion: record.version });
  }

  const loadFailed = setupQuery.isError && record === undefined;
  const stale = setupQuery.isError && record !== undefined;
  const dateText = form ? formatSlovakDate(form.date) : '';
  const invalidName = problem === 'nameRequired' || problem === 'nameTooLong';
  const invalidVenue = problem === 'venueRequired' || problem === 'venueTooLong';
  const invalidDate = problem === 'dateRequired' || problem === 'dateInvalid';

  return (
    <div className="admin-screen-content admin-setup">
      {setupQuery.isPending && (
        <p className="admin-loading" role="status" aria-busy="true">
          {t('setup.loading')}
        </p>
      )}
      {loadFailed && (
        <div className="admin-load-error">
          <EmptyState title={t('setup.loadError.title')} detail={t('setup.loadError.detail')} />
          <button className="admin-secondary-button" type="button" onClick={() => void setupQuery.refetch()}>
            <RefreshCw aria-hidden="true" />
            {t('setup.refresh')}
          </button>
        </div>
      )}
      {stale && (
        <div className="admin-notice admin-notice-stale" role="alert">
          <span>{t('setup.refreshFailed')}</span>
          <button className="admin-secondary-button" type="button" onClick={() => void setupQuery.refetch()}>
            <RefreshCw aria-hidden="true" />
            {t('setup.refresh')}
          </button>
        </div>
      )}
      {form && (
        <section className="admin-panel" aria-labelledby="setup-panel-title">
          <PanelHeading eyebrow={t('setup.panel.eyebrow')} title={t('setup.panel.title')} />
          <form className="admin-setup-form" onSubmit={submit} noValidate>
            <div className="admin-form-grid">
              <label className="admin-field admin-field-wide">
                {t('setup.fields.name')}
                <input
                  id="setup-name"
                  name="name"
                  value={form.name}
                  disabled={saving}
                  onChange={(event) => setEdits({ ...form, name: event.target.value })}
                  aria-invalid={invalidName ? true : undefined}
                  aria-describedby={problem ? 'setup-error' : undefined}
                />
              </label>
              <label className="admin-field">
                {t('setup.fields.venue')}
                <input
                  id="setup-venue"
                  name="venue"
                  value={form.venue}
                  disabled={saving}
                  onChange={(event) => setEdits({ ...form, venue: event.target.value })}
                  aria-invalid={invalidVenue ? true : undefined}
                  aria-describedby={problem ? 'setup-error' : undefined}
                />
              </label>
              <label className="admin-field">
                {t('setup.fields.date')}
                <input
                  id="setup-date"
                  name="date"
                  type="date"
                  value={form.date}
                  disabled={saving}
                  onChange={(event) => setEdits({ ...form, date: event.target.value })}
                  aria-invalid={invalidDate ? true : undefined}
                  aria-describedby={problem ? 'setup-error' : 'setup-date-hint'}
                />
                <small id="setup-date-hint" className="admin-field-hint">
                  {dateText ? t('setup.dateHint', { date: dateText }) : t('setup.dateEmpty')}
                </small>
              </label>
            </div>
            {problem && (
              <p id="setup-error" className="admin-field-error" role="alert">
                {t(`setup.validation.${problem}`)}
              </p>
            )}
            <button className="admin-primary-button" type="submit" disabled={saving}>
              {saving ? t('setup.saving') : t('setup.save')}
              <Check aria-hidden="true" />
            </button>
          </form>
        </section>
      )}
      {notice && (
        <p
          ref={noticeRef}
          tabIndex={-1}
          className={notice.tone === 'error' || notice.tone === 'stale' ? 'admin-notice admin-notice-error' : 'admin-notice'}
          role={notice.tone === 'status' ? 'status' : 'alert'}
        >
          {notice.tone === 'stale' && <CircleAlert aria-hidden="true" />}
          {notice.text}
        </p>
      )}
    </div>
  );
}
