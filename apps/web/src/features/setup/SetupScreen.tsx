import './setup.css';

import { useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { RpcError } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { adminKey, adminRequest } from '../admin/admin-api';
import { EmptyState, PanelHeading } from '../admin/shared';
import { SponsorsPanel } from '../sponsors/SponsorsPanel';
import { fetchSetup, saveSetup, setupKey, type SetupRecord } from './setup-api';
import { RefereePinPanel } from './RefereePinPanel';
import { MatchFormatPanel } from './MatchFormatPanel';
import { DivisionFormatPanel } from './DivisionFormatPanel';
import { TablesPanel } from './TablesPanel';
import { RegistrationPanel } from './RegistrationPanel';
import { LifecyclePanel } from './LifecyclePanel';
import { RegistrationSettingsPanel } from './RegistrationSettingsPanel';
import { StandingsPanel } from './StandingsPanel';
import { QueueSettingsPanel } from './QueueSettingsPanel';
import { TvSettingsPanel } from './TvSettingsPanel';
import { SupportSettingsPanel } from './SupportSettingsPanel';
import { PanelNotice } from './PanelNotice';
import { useKeepFocus, usePanelNotice } from './panel-notice';
import {
  changedDetails,
  checkSetupForm,
  formatSlovakDate,
  isSameDetails,
  trimmedDetails,
  type SetupDetails,
  type SetupProblem,
} from './setup-model';

type Field = keyof SetupDetails;

const FIELD_ID: Record<Field, string> = { name: 'setup-name', venue: 'setup-venue', date: 'setup-date' };

function toForm(record: SetupDetails): SetupDetails {
  return { name: record.name, venue: record.venue, date: record.date };
}

/** The field a problem belongs to: the first one that gets the focus. */
function fieldOf(problem: SetupProblem): Field {
  if (problem === 'nameRequired' || problem === 'nameTooLong') return 'name';
  if (problem === 'venueRequired' || problem === 'venueTooLong') return 'venue';
  return 'date';
}

/**
 * The admin tournament details (ADM-002 AC1), ported from the prototype's `SetupView`: the "Nastavenie turnaja"
 * panel with name, venue and date. The other parts of that view belong to other requirements and are not here.
 *
 * Editing works on a base: the saved record the admin started from, with its version. Only the fields the admin
 * typed are sent, against that version. A change by another admin makes the server refuse the save; the screen then
 * takes the new record as its base, keeps the typed values and says so. Nothing is overwritten without a second save.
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

  // `typed` holds only what the admin changed; `base` is the record those changes are made against (set at the first
  // change, moved only by a refused save). Until the admin types, the form follows the saved record.
  const [typed, setTyped] = useState<Partial<SetupDetails>>({});
  const [base, setBase] = useState<SetupRecord | null>(null);
  const [problem, setProblem] = useState<SetupProblem | null>(null);
  const [notice, setNotice] = usePanelNotice();
  // The PIN form saves on its own; while it does, the details form waits (one tournament version, two forms).
  const [pinPending, setPinPending] = useState(false);
  const [buffetPinPending, setBuffetPinPending] = useState(false);
  // The match format forms (DIV-010) share the tournament version too: the details form waits for them as well.
  const [formatPending, setFormatPending] = useState(false);
  // The registration window (REG-001) shares the tournament version as well.
  const [registrationPending, setRegistrationPending] = useState(false);
  // The lifecycle change (ADM-002 item 2) moves the version too: the other forms wait for it, as for the others.
  const [lifecyclePending, setLifecyclePending] = useState(false);
  // The registration settings and the standings settings (REG-005, RUL-007, RUL-008) share the tournament version as well.
  const [settingsPending, setSettingsPending] = useState(false);
  const [standingsPending, setStandingsPending] = useState(false);
  // The tap-to-confirm switch (TAB-003 item 4) shares the tournament version as well.
  const [queuePending, setQueuePending] = useState(false);
  const [tvPending, setTvPending] = useState(false);
  const [supportPending, setSupportPending] = useState(false);
  const saveRef = useRef<HTMLButtonElement>(null);

  const baseRecord = base ?? record ?? null;
  const form: SetupDetails | null = baseRecord ? { ...toForm(baseRecord), ...typed } : null;

  const saveMutation = useMutation({
    mutationFn: async (input: { changes: Partial<SetupDetails>; base: SetupRecord; details: SetupDetails }) => {
      const saved = await adminRequest(queryClient, () => saveSetup(input.changes, input.base.version));
      queryClient.setQueryData(setupKey, saved);
      void queryClient.invalidateQueries({ queryKey: adminKey('tournament') });
      return saved;
    },
    onSuccess: () => {
      setTyped({});
      setBase(null);
      setNotice({ tone: 'status', text: t('setup.saved') });
    },
    onError: async (error, input) => {
      // The answer may have been lost after the server saved, or another admin may have changed the details:
      // the current details decide what the screen says.
      const current = (await setupQuery.refetch()).data;
      if (current && isSameDetails(current, input.details)) {
        setTyped({});
        setBase(null);
        setNotice({ tone: 'status', text: t('setup.saved') });
      } else if (current && current.version !== input.base.version) {
        setBase(current);
        setNotice({ tone: 'stale', text: t('setup.stale') });
      } else if (error instanceof RpcError && error.code === 'STALE_VERSION') {
        setNotice({ tone: 'stale', text: t('setup.stale') });
      } else {
        setNotice({ tone: 'error', text: error instanceof RpcError ? translateErrorCode(error.code) : t('setup.error.network') });
      }
    },
  });

  const saving = saveMutation.isPending;
  useKeepFocus(saving, saveRef);
  const detailsBusy = saving || pinPending || buffetPinPending || formatPending || registrationPending || lifecyclePending || settingsPending || standingsPending || queuePending || tvPending || supportPending;

  function change(field: Field, value: string) {
    if (baseRecord === null) return;
    if (base === null && record) setBase(record);
    setTyped({ ...typed, [field]: value });
    setProblem(null);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (form === null || baseRecord === null || detailsBusy) return;
    setNotice(null);
    const found = checkSetupForm(form);
    setProblem(found);
    if (found) {
      document.getElementById(FIELD_ID[fieldOf(found)])?.focus();
      return;
    }
    const changes = changedDetails(baseRecord, form, Object.keys(typed) as Field[]);
    if (Object.keys(changes).length === 0) {
      // Typed back to the saved values: the form drops its edits and shows the newest record.
      setTyped({});
      setBase(null);
      setNotice({ tone: 'status', text: t('setup.unchanged') });
      return;
    }
    saveMutation.mutate({ changes, base: baseRecord, details: trimmedDetails(form) });
  }

  const loadFailed = setupQuery.isError && record === undefined;
  const stale = setupQuery.isError && record !== undefined;
  const dateText = form ? formatSlovakDate(form.date) : '';
  const problemField = problem ? fieldOf(problem) : null;
  const describe = (field: Field, hint?: string) => {
    const ids = [problemField === field ? 'setup-error' : null, hint ?? null].filter(Boolean);
    return ids.length > 0 ? ids.join(' ') : undefined;
  };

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
      {form && record && (
        <LifecyclePanel
          record={record}
          busy={saving || pinPending || formatPending || registrationPending || settingsPending || standingsPending || queuePending || tvPending || supportPending}
          onPendingChange={setLifecyclePending}
          onSaved={(saved) => {
            // The change moved the version: the details base moves to it only when the details are the same (as the others do).
            setBase((previous) => (previous && isSameDetails(previous, saved) ? saved : previous));
          }}
        />
      )}
      {form && (
        <section className="admin-panel" aria-label={t('setup.panel.title')}>
          <PanelHeading eyebrow={t('setup.panel.eyebrow')} title={t('setup.panel.title')} />
          <form className="admin-setup-form" onSubmit={submit} noValidate>
            <div className="admin-form-grid">
              <label className="admin-field admin-field-wide">
                {t('setup.fields.name')}
                <input
                  id={FIELD_ID.name}
                  name="name"
                  value={form.name}
                  disabled={detailsBusy}
                  onChange={(event) => change('name', event.target.value)}
                  aria-invalid={problemField === 'name' ? true : undefined}
                  aria-describedby={describe('name')}
                />
              </label>
              <label className="admin-field">
                {t('setup.fields.venue')}
                <input
                  id={FIELD_ID.venue}
                  name="venue"
                  value={form.venue}
                  disabled={detailsBusy}
                  onChange={(event) => change('venue', event.target.value)}
                  aria-invalid={problemField === 'venue' ? true : undefined}
                  aria-describedby={describe('venue')}
                />
              </label>
              <label className="admin-field">
                {t('setup.fields.date')}
                <input
                  id={FIELD_ID.date}
                  name="date"
                  type="date"
                  value={form.date}
                  disabled={detailsBusy}
                  onChange={(event) => change('date', event.target.value)}
                  aria-invalid={problemField === 'date' ? true : undefined}
                  aria-describedby={describe('date', 'setup-date-hint')}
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
            <button ref={saveRef} className="admin-primary-button" type="submit" disabled={detailsBusy}>
              {saving ? t('setup.saving') : t('setup.save')}
              <Check aria-hidden="true" />
            </button>
            <PanelNotice notice={notice} onDone={() => setNotice(null)} />
          </form>
        </section>
      )}
      {form && <TablesPanel />}
      {form && record && (
        // ADM-004 item 11 a, BUF-001 item 7: the two PIN panels side by side on a wide screen, stacked on the phone.
        <div className="admin-setup-pin-pair">
        <RefereePinPanel
          record={record}
          detailsBusy={saving || buffetPinPending || formatPending || registrationPending || lifecyclePending || settingsPending || standingsPending || queuePending || tvPending || supportPending}
          pending={pinPending}
          onPendingChange={setPinPending}
          onSaved={(saved) => {
            // The PIN moved the version. The details base moves to it only when the details are the same: otherwise the
            // next details save keeps the old version, is refused, and never overwrites a change the admin has not seen.
            setBase((previous) => (previous && isSameDetails(previous, saved) ? saved : previous));
          }}
        />
        {/* BUF-001 item 1: the buffet PIN, its own field next to the referee PIN (the same panel, composed, ADR 0015). */}
        <RefereePinPanel
          kind="buffet"
          record={record}
          detailsBusy={saving || pinPending || formatPending || registrationPending || lifecyclePending || settingsPending || standingsPending || queuePending || tvPending || supportPending}
          pending={buffetPinPending}
          onPendingChange={setBuffetPinPending}
          onSaved={(saved) => {
            setBase((previous) => (previous && isSameDetails(previous, saved) ? saved : previous));
          }}
        />
        </div>
      )}
      {form && record && (
        <MatchFormatPanel
          record={record}
          busy={saving || pinPending || registrationPending || lifecyclePending || settingsPending || standingsPending || queuePending || tvPending || supportPending}
          pending={formatPending}
          onPendingChange={setFormatPending}
          onSaved={(saved) => {
            // The format moved the version: the details base moves to it only when the details are the same (as the PIN does).
            setBase((previous) => (previous && isSameDetails(previous, saved) ? saved : previous));
          }}
        />
      )}
      {form && record && (
        <RegistrationPanel
          record={record}
          busy={saving || pinPending || formatPending || lifecyclePending || settingsPending || standingsPending || queuePending || tvPending || supportPending}
          onPendingChange={setRegistrationPending}
          onSaved={(saved) => {
            // The window moved the version: the details base moves to it only when the details are the same (as the PIN does).
            setBase((previous) => (previous && isSameDetails(previous, saved) ? saved : previous));
          }}
        />
      )}
      {form && record && (
        <RegistrationSettingsPanel
          record={record}
          busy={saving || pinPending || formatPending || registrationPending || lifecyclePending || standingsPending || queuePending || tvPending || supportPending}
          pending={settingsPending}
          onPendingChange={setSettingsPending}
          onSaved={(saved) => {
            // The settings moved the version: the details base moves to it only when the details are the same (as the others do).
            setBase((previous) => (previous && isSameDetails(previous, saved) ? saved : previous));
          }}
        />
      )}
      {form && record && (
        <StandingsPanel
          record={record}
          busy={saving || pinPending || formatPending || registrationPending || lifecyclePending || settingsPending || queuePending || tvPending || supportPending}
          pending={standingsPending}
          onPendingChange={setStandingsPending}
          onSaved={(saved) => {
            setBase((previous) => (previous && isSameDetails(previous, saved) ? saved : previous));
          }}
        />
      )}
      {form && record && (
        <QueueSettingsPanel
          record={record}
          busy={saving || pinPending || formatPending || registrationPending || lifecyclePending || settingsPending || standingsPending || tvPending || supportPending}
          pending={queuePending}
          onPendingChange={setQueuePending}
          onSaved={(saved) => {
            setBase((previous) => (previous && isSameDetails(previous, saved) ? saved : previous));
          }}
        />
      )}
      {form && record && (
        <TvSettingsPanel
          record={record}
          busy={saving || pinPending || formatPending || registrationPending || lifecyclePending || settingsPending || standingsPending || queuePending || supportPending}
          pending={tvPending}
          onPendingChange={setTvPending}
          onSaved={(saved) => {
            setBase((previous) => (previous && isSameDetails(previous, saved) ? saved : previous));
          }}
        />
      )}
      {form && record && (
        <SupportSettingsPanel
          record={record}
          busy={saving || pinPending || formatPending || registrationPending || lifecyclePending || settingsPending || standingsPending || queuePending || tvPending}
          pending={supportPending}
          onPendingChange={setSupportPending}
          onSaved={(saved) => {
            setBase((previous) => (previous && isSameDetails(previous, saved) ? saved : previous));
          }}
        />
      )}
      {record && <DivisionFormatPanel settings={record.settings} />}
      {form && <SponsorsPanel />}
    </div>
  );
}
