import { useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Check, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { RpcError, isUnanswered, randomRequestId } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { PanelHeading } from '../admin/shared';
import { setupKey, type SetupRecord } from './setup-api';
import { sendSettingsAttempt, type SettingsAttempt } from './settings-attempt';
import { PanelNotice } from './PanelNotice';
import { useKeepFocus, usePanelNotice } from './panel-notice';
import {
  checkStandingsForm,
  moveCriterion,
  standingsOf,
  standingsPatch,
  toStandingsForm,
  type RankingCriterion,
  type StandingsForm,
} from './standings-model';

interface StandingsPanelProps {
  /** The live record from the query cache: its version and settings are the current ones. */
  record: SetupRecord;
  /** True while another form on the page saves; the forms share one tournament version, so they wait for each other. */
  busy: boolean;
  /** True while this panel saves; the page uses it to hold the other forms back. */
  pending: boolean;
  onPendingChange: (pending: boolean) => void;
  /** The saved record (its version is new); the page takes it as the details base only when the details are unchanged. */
  onSaved: (saved: SetupRecord) => void;
}

const POINT_FIELDS = [
  { key: 'winPoints', label: 'setup.standings.win', id: 'setup-standings-win' },
  { key: 'playedLossPoints', label: 'setup.standings.playedLoss', id: 'setup-standings-played-loss' },
  { key: 'walkoverLossPoints', label: 'setup.standings.walkoverLoss', id: 'setup-standings-walkover-loss' },
] as const;

/**
 * The standings settings on the setup screen: the points for a win, a played loss and a walkover loss (RUL-007 item 2), and the
 * order of the ranking criteria (RUL-008 item 2). The order is a list the admin moves one place at a time; the admin's decision
 * or a draw is shown last and is not part of it. Saving follows the registration settings: only what changed is sent, against
 * the version the admin was looking at; a typed value stays on a failed save; a lost or 520-up answer keeps the attempt for its
 * retry.
 */
export function StandingsPanel({ record, busy: otherBusy, pending, onPendingChange, onSaved }: StandingsPanelProps) {
  const { t } = useTranslation('admin');
  const queryClient = useQueryClient();
  const [notice, setNotice] = usePanelNotice();
  const saveRef = useRef<HTMLButtonElement>(null);
  useKeepFocus(pending, saveRef);
  const saved = standingsOf(record.settings);
  const [typed, setTyped] = useState<Partial<StandingsForm>>({});
  const [problem, setProblem] = useState<'pointsInvalid' | 'orderInvalid' | null>(null);
  const [lost, setLost] = useState<SettingsAttempt | null>(null);
  const form: StandingsForm = { ...toStandingsForm(saved), ...typed };
  const busy = pending || otherBusy;
  const locked = busy || lost !== null;

  function change(patch: Partial<StandingsForm>) {
    setTyped({ ...typed, ...patch });
    setProblem(null);
  }

  function move(index: number, direction: -1 | 1) {
    change({ tiebreakOrder: moveCriterion(form.tiebreakOrder, index, direction) });
  }

  async function run(attempt: SettingsAttempt) {
    onPendingChange(true);
    setNotice(null);
    try {
      const next = await sendSettingsAttempt(queryClient, attempt);
      setLost(null);
      setTyped({});
      onSaved(next);
      setNotice({ tone: 'status', text: t('setup.standings.saved') });
    } catch (error) {
      if (isUnanswered(error)) {
        setLost(attempt);
        setNotice({ tone: 'error', text: t('setup.standings.unknown') });
      } else {
        setLost(null);
        if (error instanceof RpcError && error.code === 'STALE_VERSION') {
          await queryClient.invalidateQueries({ queryKey: setupKey });
          setNotice({ tone: 'stale', text: t('setup.standings.stale') });
        } else {
          setNotice({ tone: 'error', text: error instanceof RpcError ? translateErrorCode(error.code) : t('setup.error.network') });
        }
      }
    } finally {
      onPendingChange(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (lost !== null) {
      void run(lost);
      return;
    }
    setNotice(null);
    const found = checkStandingsForm(form);
    setProblem(found);
    if (found) return;
    const settings = standingsPatch(saved, form);
    if (settings === null) {
      setTyped({});
      setNotice({ tone: 'status', text: t('setup.standings.unchanged') });
      return;
    }
    void run({ requestId: randomRequestId(), version: record.version, settings });
  }

  return (
    <section className="admin-panel admin-setup-standings" aria-label={t('setup.standings.title')}>
      <PanelHeading eyebrow={t('setup.standings.eyebrow')} title={t('setup.standings.title')} />
      <p className="admin-field-hint">{t('setup.standings.effectNote')}</p>
      <form className="admin-setup-form" onSubmit={submit} noValidate>
        <div className="admin-form-grid">
          {POINT_FIELDS.map((field) => (
            <label className="admin-field" key={field.key}>
              {t(field.label)}
              <input
                id={field.id}
                name={field.key}
                type="number"
                inputMode="numeric"
                min={0}
                step={1}
                value={form[field.key]}
                disabled={locked}
                onChange={(event) => change({ [field.key]: event.target.value })}
                aria-invalid={problem === 'pointsInvalid' ? true : undefined}
                aria-describedby={problem === 'pointsInvalid' ? 'setup-standings-error' : undefined}
              />
            </label>
          ))}
        </div>
        <fieldset className="admin-field admin-field-wide">
          <legend>{t('setup.standings.orderLegend')}</legend>
          <ol className="admin-standings-order" aria-describedby="setup-standings-order-hint">
            {form.tiebreakOrder.map((criterion: RankingCriterion, index) => (
              <li key={criterion}>
                <span>{`${index + 1}. ${t(`setup.standings.criteria.${criterion}`)}`}</span>
                <button
                  className="admin-secondary-button"
                  type="button"
                  disabled={locked || index === 0}
                  onClick={() => move(index, -1)}
                  aria-label={t('setup.standings.moveUp', { name: t(`setup.standings.criteria.${criterion}`) })}
                >
                  <ArrowUp aria-hidden="true" />
                </button>
                <button
                  className="admin-secondary-button"
                  type="button"
                  disabled={locked || index === form.tiebreakOrder.length - 1}
                  onClick={() => move(index, 1)}
                  aria-label={t('setup.standings.moveDown', { name: t(`setup.standings.criteria.${criterion}`) })}
                >
                  <ArrowDown aria-hidden="true" />
                </button>
              </li>
            ))}
            <li className="admin-standings-last">
              <span>{`${form.tiebreakOrder.length + 1}. ${t('setup.standings.lastDecision')}`}</span>
            </li>
          </ol>
          <small id="setup-standings-order-hint" className="admin-field-hint">
            {t('setup.standings.orderHint')}
          </small>
        </fieldset>
        {problem && (
          <p id="setup-standings-error" className="admin-field-error" role="alert">
            {t(`setup.standings.validation.${problem}`)}
          </p>
        )}
        <button ref={saveRef} className="admin-primary-button" type="submit" disabled={busy}>
          {lost !== null ? (
            <>
              <RefreshCw aria-hidden="true" />
              {t('setup.standings.retry')}
            </>
          ) : (
            <>
              {pending ? t('setup.standings.saving') : t('setup.standings.save')}
              <Check aria-hidden="true" />
            </>
          )}
        </button>
        <PanelNotice notice={notice} onDone={() => setNotice(null)} />
      </form>
    </section>
  );
}
