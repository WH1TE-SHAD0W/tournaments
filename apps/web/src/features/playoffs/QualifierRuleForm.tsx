import { useId, useState, type FormEvent } from 'react';
import { ONE_GROUP_BRACKET_MIN } from '@tournaments/rules';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, Lock } from 'lucide-react';
import { RpcError, RpcNetworkError } from '@/lib/rpc';
import { translateErrorCode } from '@/lib/i18n';
import { adminKey } from '../admin/admin-api';
import { PanelHeading } from '../admin/shared';
import { saveQualifiersRule, type QualifiersRule, type QualifiersView } from './playoffs-api';
import { ruleLimit, ruleReadOnly, suggestedTotal } from './playoffs-model';

type Mode = QualifiersRule['mode'];
const MODES: readonly Mode[] = ['per_group', 'total'];

/**
 * BRK-002 item 1, RUL-009 item 1: the admin sets how many advance, per group or a total for the division, saved with
 * `PUT .../qualifiers-rule`. Composed (ADR 0015) from the prototype's adult-pool panel (`admin-panel`, `PanelHeading`,
 * `admin-field` with a select and a number input) and its `admin-small-primary` button. The limits mirror the server's
 * from the group sizes in the qualifiers view (see `ruleLimit`); the server stays the check. A refused save keeps the
 * typed value; once the playoff has begun the fields are shown read-only.
 *
 * BRK-002 item 1 Default (#899): for a total the panel suggests the largest power of two not above the players in the
 * groups (`suggestedTotal`, the same group sizes as `ruleLimit`), prefills it when the mode is switched to a total that
 * is not the saved rule, and offers it again with a `admin-secondary-button` while another number is typed. Any other
 * total saves as typed, with no warning.
 */
export function QualifierRuleForm({ view, onSaved }: { view: QualifiersView; onSaved: () => void }) {
  const { t } = useTranslation('playoffs');
  const queryClient = useQueryClient();
  const id = useId();
  const [mode, setMode] = useState<Mode>(view.rule.mode);
  const [count, setCount] = useState(String(view.rule.count));

  const mutation = useMutation({
    mutationFn: (rule: QualifiersRule) => saveQualifiersRule(queryClient, view.divisionId, rule),
    onSuccess: onSaved,
    onError: (error) => {
      // A playoff that has begun is shown read-only after the refetch; the typed value stays either way.
      if (error instanceof RpcError && error.status === 409) void queryClient.invalidateQueries({ queryKey: adminKey('playoffs', view.divisionId) });
    },
  });

  const readOnly = ruleReadOnly(view);
  const max = ruleLimit(view, mode);
  const suggestion = suggestedTotal(ruleLimit(view, 'total'));
  const whole = /^\d+$/.test(count.trim()) ? Number(count.trim()) : null;
  const invalid = whole === null || whole < 1 ? t('rule.invalidWhole') : whole > max ? t('rule.tooMany', { max }) : null;
  const unchanged = whole === view.rule.count && mode === view.rule.mode;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (readOnly || invalid !== null || whole === null || mutation.isPending) return;
    mutation.mutate({ mode, count: whole });
  };

  return (
    <section className="admin-panel bracket-rule-panel" aria-label={t('rule.title')}>
      <PanelHeading eyebrow={t('rule.eyebrow')} title={t('rule.title')} />
      <form className="bracket-rule-form" onSubmit={submit} noValidate>
        <fieldset disabled={readOnly}>
          <legend className="sr-only">{t('rule.title')}</legend>
          <label className="admin-field">
            {t('rule.modeLabel')}
            <span className="admin-select-wrap">
              <select
                value={mode}
                onChange={(event) => {
                  const next = event.target.value as Mode;
                  setMode(next);
                  // A switch to a total starts from the saved total, else from the suggestion; a typed count stays otherwise.
                  if (next === 'total' && view.rule.mode === 'total') setCount(String(view.rule.count));
                  else if (next === 'total' && suggestion !== null) setCount(String(suggestion));
                  mutation.reset();
                }}
              >
                {MODES.map((m) => (
                  <option key={m} value={m}>
                    {t(`rule.mode.${m}`)}
                  </option>
                ))}
              </select>
              <ChevronDown aria-hidden="true" />
            </span>
          </label>
          <label className="admin-field">
            {t('rule.countLabel')}
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={max}
              step={1}
              value={count}
              aria-invalid={!readOnly && invalid !== null}
              aria-describedby={!readOnly && invalid !== null ? `${errorId} ${hintId}` : hintId}
              onChange={(event) => {
                setCount(event.target.value);
                mutation.reset();
              }}
            />
          </label>
          {!readOnly && (
            <button type="submit" className="admin-small-primary" disabled={invalid !== null || unchanged || mutation.isPending}>
              <Check aria-hidden="true" />
              {mutation.isPending ? t('rule.saving') : t('rule.save')}
            </button>
          )}
        </fieldset>
      </form>

      {readOnly ? (
        <p className="bracket-muted bracket-rule-locked" role="status">
          <Lock aria-hidden="true" />
          {t(view.status === 'confirmed' ? 'rule.readOnly' : 'rule.readOnlyDecider')}
        </p>
      ) : (
        <>
          {invalid !== null && (
            <p className="bracket-rule-error" id={errorId}>
              {invalid}
            </p>
          )}
          <p className="bracket-muted" id={hintId}>
            {t(mode === 'per_group' ? 'rule.hintPerGroup' : 'rule.hintTotal', { max })}
          </p>
          {mode === 'total' && suggestion !== null && (
            <div className="bracket-rule-suggestion">
              <p className="bracket-muted">{t('rule.suggested', { total: suggestion })}</p>
              {whole !== suggestion && (
                <button
                  type="button"
                  className="admin-secondary-button"
                  onClick={() => {
                    setCount(String(suggestion));
                    mutation.reset();
                  }}
                >
                  {t('rule.useSuggested', { total: suggestion })}
                </button>
              )}
            </div>
          )}
          {mutation.isError && (
            <p className="bracket-rule-error" role="alert">
              {failureText(t, mutation.error)}
            </p>
          )}
        </>
      )}
    </section>
  );
}

const ALL = 'all';

type RuleErrorKey = 'rule.errorCount' | 'rule.errorStage' | 'rule.errorNetwork';

/** What a refused save says: the count over the server's limit, a playoff that has begun, no answer, or the code translated. */
function failureText(t: (key: RuleErrorKey) => string, error: unknown): string {
  if (error instanceof RpcNetworkError) return t('rule.errorNetwork');
  if (error instanceof RpcError) {
    if (error.status === 400 && error.field === 'count') return t('rule.errorCount');
    if (error.status === 409 && error.code === 'INVALID_STATE') return t('rule.errorStage');
    return translateErrorCode(error.code);
  }
  return translateErrorCode('INTERNAL_ERROR');
}

/**
 * The rule of a division of one group with a bracket (BRK-002 item 4, DIV-005): everyone advances ("Všetci"), or a
 * smaller number from 4. No v0 design (ADR 0015): the rule panel with one select. `players` and `eligible` are the
 * division's active players and, of those, the ones who may advance; undefined while they load.
 */
export function OneGroupRuleForm({ view, players, eligible, playersFailed, onRetry, onSaved }: { view: QualifiersView; players: number | undefined; eligible: number | undefined; playersFailed: boolean; onRetry: () => void; onSaved: () => void }) {
  const { t } = useTranslation('playoffs');
  const queryClient = useQueryClient();
  const id = useId();
  const stored = view.everyone ? ALL : String(view.rule.count);
  const [choice, setChoice] = useState(stored);
  const mutation = useMutation({
    mutationFn: (rule: QualifiersRule) => saveQualifiersRule(queryClient, view.divisionId, rule),
    onSuccess: onSaved,
    onError: (error) => {
      if (error instanceof RpcError && error.status === 409) void queryClient.invalidateQueries({ queryKey: adminKey('playoffs', view.divisionId) });
    },
  });
  const readOnly = ruleReadOnly(view);
  const counts = new Set<number>();
  for (let n = ONE_GROUP_BRACKET_MIN; eligible !== undefined && n < eligible; n += 1) counts.add(n);
  if (!view.everyone) counts.add(view.rule.count);
  const hintId = `${id}-hint`;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (readOnly || choice === stored || players === undefined || mutation.isPending) return;
    // "Všetci" is stored as the number of active players: the server takes no number under 4 here, and one at or above
    // the eligible players counts as everyone.
    mutation.mutate({ mode: 'total', count: choice === ALL ? players : Number(choice) });
  };

  return (
    <section className="admin-panel bracket-rule-panel" aria-label={t('rule.title')}>
      <PanelHeading eyebrow={t('rule.eyebrow')} title={t('rule.title')} />
      <form className="bracket-rule-form" onSubmit={submit} noValidate>
        <fieldset disabled={readOnly}>
          <legend className="sr-only">{t('rule.title')}</legend>
          <label className="admin-field">
            {t('rule.countLabel')}
            <span className="admin-select-wrap">
              <select
                value={choice}
                aria-describedby={readOnly ? undefined : hintId}
                onChange={(event) => {
                  setChoice(event.target.value);
                  mutation.reset();
                }}
              >
                <option value={ALL}>{t('rule.everyone')}</option>
                {[...counts].sort((a, b) => a - b).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
              <ChevronDown aria-hidden="true" />
            </span>
          </label>
          {!readOnly && (
            <button type="submit" className="admin-small-primary" disabled={choice === stored || players === undefined || mutation.isPending}>
              <Check aria-hidden="true" />
              {mutation.isPending ? t('rule.saving') : t('rule.save')}
            </button>
          )}
        </fieldset>
      </form>
      {readOnly ? (
        <p className="bracket-muted bracket-rule-locked" role="status">
          <Lock aria-hidden="true" />
          {t(view.status === 'confirmed' ? 'rule.readOnly' : 'rule.readOnlyDecider')}
        </p>
      ) : (
        <>
          <p className="bracket-muted" id={hintId}>
            {t('rule.hintOneGroup')}
          </p>
          {playersFailed && (
            <div className="bracket-rule-suggestion">
              <p className="bracket-rule-error" role="alert">
                {t('rule.playersError')}
              </p>
              <button type="button" className="admin-secondary-button" onClick={onRetry}>
                {t('rule.retry')}
              </button>
            </div>
          )}
          {mutation.isError && (
            <p className="bracket-rule-error" role="alert">
              {failureText(t, mutation.error)}
            </p>
          )}
        </>
      )}
    </section>
  );
}
