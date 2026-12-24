import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, SlidersHorizontal, Trophy, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { adminKey, adminRequest } from '../admin/admin-api';
import { BestOfTable } from '../setup/BestOfTable';
import { useDialogBehaviour } from '../setup/dialog-behaviour';
import { fetchSetup, setupKey } from '../setup/setup-api';
import { fetchGroups } from '../groups/api';
import { divisionOwnFormat, PLAYOFF_KEYS, tournamentFormat, type FormatChoice, type FormatKey } from '../setup/setup-model';
import { checkRule, DEFAULT_GROUP_SIZE, isOpenEnd, OPEN_END_AGE, ruleChange, type AdminDivision, type RuleProblem, type RuleValues } from './divisions-model';
import {
  checkSizing,
  formatChange,
  GROUP_COUNT_MAX,
  GROUP_COUNT_MIN,
  GROUP_SIZE_MAX,
  GROUP_SIZE_MIN,
  groupPlan,
  playoffSwitch,
  sizingChange,
  storedMode,
  type RulesChange,
  type SizingMode,
  type SizingProblem,
} from './rules-model';

interface RulesDialogProps {
  division: AdminDivision;
  /** The caption of the card ("Vek 0–17 · Bez rozdielu"). */
  caption: string;
  /** Active players, or undefined while they load: the preview then shows no plan. */
  activeCount: number | undefined;
  /** Of the active players, those who may advance (not club players); undefined while they load. */
  eligibleCount: number | undefined;
  busy: boolean;
  /** The text of a refused or lost save that keeps the pop-up open, or null. */
  failure: string | null;
  onSubmit: (change: RulesChange) => void;
  onClose: () => void;
}

const INPUT =
  'h-11 w-full rounded-md border border-border bg-background px-3 font-mono text-sm font-semibold tabular-nums text-foreground outline-none focus:border-primary aria-[invalid=true]:border-danger';

/**
 * The rules pop-up of a division (#1116), the look of the AI Studio export's RulesModal: the header with the division and
 * its players, the group sizing (DIV-005 AC1) with a live plan (RUL-005), the best-of per stage and round (DIV-010 AC2) and
 * the Cancel and Save footer. The age and sex fields are our card's rule form (DIV-001 AC2), kept as they were.
 *
 * Every field shows the stored value until the admin changes it, and follows a refetch while untouched; a save sends only
 * the fields that differ from what is stored, so another admin's change to another field is not overwritten.
 */
export function RulesDialog({ division, caption, activeCount, eligibleCount, busy, failure, onSubmit, onClose }: RulesDialogProps) {
  const { t } = useTranslation('divisions');
  const { t: tAdmin } = useTranslation('admin');
  const queryClient = useQueryClient();
  const dialog = useRef<HTMLElement>(null);
  const first = useRef<HTMLInputElement>(null);
  useDialogBehaviour(dialog, first, onClose, busy, null);

  // DIV-005 item 5: from the start on only the one-group playoff can change (until the bracket is confirmed).
  const playoffOnly = division.stage !== 'pool';
  const drawn = useQuery({
    queryKey: adminKey('groups', division.id),
    queryFn: () => fetchGroups(queryClient, division.id),
    enabled: playoffOnly,
    retry: false,
  });

  // The tournament's best-of values: what "Ako v turnaji" means for this division.
  const setup = useQuery({ queryKey: setupKey, queryFn: () => adminRequest(queryClient, fetchSetup), retry: false });
  const inherited = setup.data ? tournamentFormat(setup.data.settings) : null;

  // DIV-001 AC2: the age range and the sex rule, as the card's rule form had them.
  const { minAge: storedMin, maxAge: storedMax, sexRule: storedSex } = division;
  const seen = useRef<RuleValues>({ minAge: storedMin, maxAge: storedMax, sexRule: storedSex });
  const touched = useRef({ min: false, max: false, sex: false });
  const [minText, setMinText] = useState(String(storedMin));
  const [openEnd, setOpenEnd] = useState(isOpenEnd({ maxAge: storedMax }));
  const [maxText, setMaxText] = useState(isOpenEnd({ maxAge: storedMax }) ? '' : String(storedMax));
  const [sexRule, setSexRule] = useState<RuleValues['sexRule']>(storedSex);
  const [ruleProblem, setRuleProblem] = useState<RuleProblem | null>(null);

  useEffect(() => {
    const previous = seen.current;
    if (previous.minAge === storedMin && previous.maxAge === storedMax && previous.sexRule === storedSex) return;
    seen.current = { minAge: storedMin, maxAge: storedMax, sexRule: storedSex };
    if (!touched.current.min && previous.minAge !== storedMin) setMinText(String(storedMin));
    if (!touched.current.max && previous.maxAge !== storedMax) {
      setOpenEnd(isOpenEnd({ maxAge: storedMax }));
      setMaxText(isOpenEnd({ maxAge: storedMax }) ? '' : String(storedMax));
    }
    if (!touched.current.sex && previous.sexRule !== storedSex) setSexRule(storedSex);
  }, [storedMin, storedMax, storedSex]);

  // DIV-005 AC1: a typed value wins; an untouched one shows what is stored.
  const [typedMode, setTypedMode] = useState<SizingMode | null>(null);
  const [typedSize, setTypedSize] = useState<string | null>(null);
  const [typedCount, setTypedCount] = useState<string | null>(null);
  const [sizingProblem, setSizingProblem] = useState<SizingProblem | null>(null);
  const mode = typedMode ?? storedMode(division);
  const sizeText = typedSize ?? String(division.groupSize ?? DEFAULT_GROUP_SIZE);
  const countText = typedCount ?? String(division.groupCount ?? 2);

  // DIV-010 AC2: the division's own value per key, or null for "as the tournament".
  const [typedFormat, setTypedFormat] = useState<Partial<Record<FormatKey, FormatChoice>>>({});
  const own = divisionOwnFormat(division.bestOfOverrides);
  const formatValue = (key: FormatKey): FormatChoice => (key in typedFormat ? (typedFormat[key] as FormatChoice) : own[key]);

  const plan = activeCount === undefined ? null : groupPlan(activeCount, mode, sizeText, countText);

  // DIV-005 items 5 and 6: how many groups it plays (drawn ones after the start, else the plan above).
  const groupCount = playoffOnly ? (drawn.data as unknown[] | undefined)?.length : plan?.sizes.length;
  // After the start the switch waits for the drawn groups: without them it could not say whether it applies.
  const groupsUnread = playoffOnly && drawn.data === undefined;
  const several = (groupCount ?? 1) > 1;
  const [typedPlayoff, setTypedPlayoff] = useState<boolean | null>(null);
  const counted = activeCount !== undefined && eligibleCount !== undefined;
  const choice = typedPlayoff === null ? (division.oneGroupPlayoff ?? null) : typedPlayoff ? 'on' : 'off';
  const playoff = counted && !groupsUnread ? playoffSwitch(activeCount, eligibleCount, choice) : null;
  // Several groups always have a bracket, so the switch does not apply to them.
  const playoffOff = playoff === null || several || playoff.unavailable;

  // After the start the switch is the only field: it takes the focus once it can be used, the pop-up itself till then.
  useEffect(() => {
    if (!playoffOnly) return;
    if (playoffOff) dialog.current?.focus();
    else first.current?.focus();
  }, [playoffOnly, playoffOff]);

  const ids = {
    title: `rules-${division.id}-title`,
    ruleError: `rule-${division.id}-error`,
    min: `rule-${division.id}-min`,
    max: `rule-${division.id}-max`,
    sex: `rule-${division.id}-sex`,
    size: `rules-${division.id}-size`,
    count: `rules-${division.id}-count`,
    sizingError: `rules-${division.id}-sizing-error`,
    playoff: `rules-${division.id}-one-group`,
    playoffHint: `rules-${division.id}-one-group-hint`,
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // Only a switch the admin moved is sent, and only when it differs from what is stored.
    const playoffChange = typedPlayoff === null || playoffOff || choice === (division.oneGroupPlayoff ?? null) ? {} : { oneGroupPlayoff: choice as 'on' | 'off' };
    if (playoffOnly) return onSubmit(playoffChange);
    const foundRule = checkRule({ minAge: minText, maxAge: maxText, openEnd });
    const foundSizing = checkSizing(mode, sizeText, countText);
    setRuleProblem(foundRule);
    setSizingProblem(foundSizing);
    if (foundRule || foundSizing) return;
    const rule = ruleChange({ minAge: Number(minText.trim()), maxAge: openEnd ? OPEN_END_AGE : Number(maxText.trim()), sexRule }, seen.current);
    onSubmit({ ...rule, ...sizingChange(division, mode, sizeText, countText), ...playoffChange, format: formatChange(division, typedFormat) });
  };

  const ruleInvalid = ruleProblem !== null;
  const ruleDescribedBy = ruleInvalid ? ids.ruleError : undefined;
  const players = activeCount === undefined ? t('screen.members.loading') : t('screen.rules.players', { count: activeCount });
  const modes: Array<{ id: SizingMode; label: string }> = [
    { id: 'size', label: t('screen.rules.sizing.auto') },
    { id: 'count', label: t('screen.rules.sizing.count') },
  ];

  return (
    <div className="admin-dialog-backdrop">
      <section ref={dialog} tabIndex={-1} className="admin-dialog admin-rules-dialog" role="dialog" aria-modal="true" aria-labelledby={ids.title}>
        {/* Header */}
        <header className="flex items-start justify-between gap-4 border-b border-border pb-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
              <SlidersHorizontal aria-hidden="true" className="h-3.5 w-3.5 text-primary" />
              <span>{t('screen.rules.eyebrow')}</span>
            </div>
            <h2 id={ids.title} className="mt-1 truncate text-lg font-bold text-foreground">
              {division.name}
            </h2>
            <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
              {t('screen.rules.subtitle', { caption, players })}
            </p>
          </div>
          <button type="button" className="admin-icon-button admin-rules-close" aria-label={t('screen.rules.close')} onClick={onClose} disabled={busy}>
            <X aria-hidden="true" />
          </button>
        </header>

        <form className="flex flex-col gap-5" onSubmit={submit} noValidate>
          {playoffOnly && <p className="admin-field-hint">{t('screen.rules.playoffOnly')}</p>}
          {/* Age and sex: the card's rule form (DIV-001 AC2) */}
          <div className="admin-rule-form">
            <fieldset className="admin-rule-fields" disabled={playoffOnly}>
              <legend className="sr-only">{t('screen.rule.label', { name: division.name })}</legend>
              <label className="admin-rule-field" htmlFor={ids.min}>
                <span>{t('screen.rule.from')}</span>
                <input ref={playoffOnly ? undefined : first} id={ids.min} type="number" inputMode="numeric" min={0} max={OPEN_END_AGE} value={minText} onChange={(event) => { touched.current.min = true; setMinText(event.target.value); }} aria-invalid={ruleInvalid || undefined} aria-describedby={ruleDescribedBy} />
              </label>
              {openEnd ? (
                <div className="admin-rule-field">
                  <span>{t('screen.rule.to')}</span>
                  <div className="admin-age-open-end">{t('screen.rule.openEnd')}</div>
                </div>
              ) : (
                <label className="admin-rule-field" htmlFor={ids.max}>
                  <span>{t('screen.rule.to')}</span>
                  <input id={ids.max} type="number" inputMode="numeric" min={0} max={OPEN_END_AGE} value={maxText} onChange={(event) => { touched.current.max = true; setMaxText(event.target.value); }} aria-invalid={ruleInvalid || undefined} aria-describedby={ruleDescribedBy} />
                </label>
              )}
              <label className="admin-rule-check">
                <input type="checkbox" checked={openEnd} onChange={(event) => { touched.current.max = true; setOpenEnd(event.target.checked); setRuleProblem(null); }} />
                <span>{t('screen.rule.openEnd')}</span>
              </label>
              <label className="admin-rule-field" htmlFor={ids.sex}>
                <span>{t('screen.rule.sex')}</span>
                <select id={ids.sex} value={sexRule} onChange={(event) => { touched.current.sex = true; setSexRule(event.target.value as RuleValues['sexRule']); }}>
                  <option value="any">{t('screen.sex.any')}</option>
                  <option value="male">{t('screen.sex.male')}</option>
                  <option value="female">{t('screen.sex.female')}</option>
                </select>
              </label>
            </fieldset>
            {ruleProblem && (
              <p id={ids.ruleError} className="admin-field-error" role="alert">
                {t(`screen.validation.${ruleProblem}`)}
              </p>
            )}
            <p className="admin-field-hint">{t('screen.rule.note')}</p>
          </div>

          {/* Section 1: group sizing (DIV-005 AC1) and the group stage's best-of (DIV-010) */}
          <fieldset disabled={playoffOnly} className="m-0 flex min-w-0 flex-col gap-3 border-0 border-t border-solid border-border p-0 pt-5">
            <h3 className="m-0 text-sm font-bold text-foreground">{t('screen.rules.sizing.title')}</h3>
            <div className="grid grid-cols-2 gap-1.5 rounded-md border border-border bg-card p-1" role="group" aria-label={t('screen.rules.sizing.title')}>
              {modes.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={mode === item.id}
                  onClick={() => {
                    setTypedMode(item.id);
                    setSizingProblem(null);
                  }}
                  className={`min-h-11 whitespace-nowrap rounded px-3 py-2 text-xs font-semibold transition-colors ${
                    mode === item.id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {mode === 'size' ? (
              <label className="block max-w-[220px]" htmlFor={ids.size}>
                <span className="mb-1.5 block text-xs text-muted-foreground">{t('screen.rules.sizing.target')}</span>
                <input
                  id={ids.size}
                  type="number"
                  inputMode="numeric"
                  min={GROUP_SIZE_MIN}
                  max={GROUP_SIZE_MAX}
                  value={sizeText}
                  onChange={(event) => {
                    setTypedSize(event.target.value);
                    setSizingProblem(null);
                  }}
                  aria-invalid={sizingProblem === 'groupSize' || undefined}
                  aria-describedby={sizingProblem ? ids.sizingError : undefined}
                  className={INPUT}
                />
              </label>
            ) : (
              <div className="flex flex-col gap-2">
                <label className="block max-w-[220px]" htmlFor={ids.count}>
                  <span className="mb-1.5 block text-xs text-muted-foreground">{t('screen.rules.sizing.exactCount')}</span>
                  <input
                    id={ids.count}
                    type="number"
                    inputMode="numeric"
                    min={GROUP_COUNT_MIN}
                    max={GROUP_COUNT_MAX}
                    value={countText}
                    onChange={(event) => {
                      setTypedCount(event.target.value);
                      setSizingProblem(null);
                    }}
                    aria-invalid={sizingProblem === 'groupCount' || undefined}
                    aria-describedby={sizingProblem ? ids.sizingError : undefined}
                    className={INPUT}
                  />
                </label>
                <p className="m-0 text-xs text-muted-foreground">{t('screen.rules.sizing.countHint')}</p>
              </div>
            )}
            {sizingProblem && (
              <p id={ids.sizingError} className="admin-field-error" role="alert">
                {t(`screen.rules.validation.${sizingProblem}`, { min: sizingProblem === 'groupSize' ? GROUP_SIZE_MIN : GROUP_COUNT_MIN, max: sizingProblem === 'groupSize' ? GROUP_SIZE_MAX : GROUP_COUNT_MAX })}
              </p>
            )}
            {inherited && (
              <BestOfTable id={`rules-${division.id}-group`} rows={['group']} value={formatValue} inherited={inherited} disabled={busy || playoffOnly} onChange={(key, value) => setTypedFormat({ ...typedFormat, [key]: value })} />
            )}
          </fieldset>

          {/* Section 2: the playoff rounds' best-of (DIV-010 AC2) */}
          <div className="flex flex-col gap-4 border-t border-border pt-5">
            <div className="flex items-center gap-2.5">
              <Trophy aria-hidden="true" className="h-4 w-4 shrink-0 text-primary" />
              <div>
                <h3 className="m-0 text-sm font-bold text-foreground">{t('screen.rules.playoff.title')}</h3>
                <p className="m-0 text-xs text-muted-foreground">{t('screen.rules.playoff.hint')}</p>
              </div>
            </div>
            {/* DIV-005 item 5: the one-group playoff. No v0 design: the dialog's own checkbox row, as a switch. */}
            <div className="flex flex-col gap-1.5">
              <label className="admin-rule-switch" htmlFor={ids.playoff}>
                <input
                  ref={playoffOnly ? first : undefined}
                  id={ids.playoff}
                  type="checkbox"
                  role="switch"
                  checked={playoff !== null && (several || (playoff.on && !playoff.unavailable))}
                  disabled={busy || playoffOff}
                  aria-describedby={ids.playoffHint}
                  onChange={(event) => setTypedPlayoff(event.target.checked)}
                />
                <span>{t('screen.rules.playoff.oneGroup')}</span>
              </label>
              <p id={ids.playoffHint} className="admin-field-hint m-0">
                {playoff === null
                  ? groupsUnread && drawn.isError
                    ? t('screen.rules.playoff.groupsError')
                    : t('screen.members.loading')
                  : several
                    ? t('screen.rules.playoff.severalGroups')
                    : playoff.unavailable
                      ? t('screen.rules.playoff.tooFew')
                      : `${t(playoff.on ? 'screen.rules.playoff.on' : 'screen.rules.playoff.off')}${playoff.automatic ? ` ${t('screen.rules.playoff.automatic')}` : ''}`}
              </p>
              {groupsUnread && drawn.isError && (
                <button type="button" className="admin-text-button self-start" onClick={() => void drawn.refetch()}>
                  {t('screen.rules.format.retry')}
                </button>
              )}
            </div>
            {inherited ? (
              <>
                <BestOfTable id={`rules-${division.id}-playoff`} rows={PLAYOFF_KEYS} value={formatValue} inherited={inherited} disabled={busy || playoffOnly} onChange={(key, value) => setTypedFormat({ ...typedFormat, [key]: value })} />
                <p className="admin-field-hint">{tAdmin('setup.format.roundsNote')}</p>
              </>
            ) : setup.isError ? (
              <div className="flex flex-wrap items-center gap-2">
                <p className="admin-field-error" role="alert">
                  {t('screen.rules.format.loadError')}
                </p>
                <button type="button" className="admin-text-button" onClick={() => void setup.refetch()}>
                  {t('screen.rules.format.retry')}
                </button>
              </div>
            ) : (
              <p className="admin-field-hint" role="status">
                {t('screen.rules.format.loading')}
              </p>
            )}
          </div>

          {/* Live preview (RUL-005) */}
          <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
            <div className="flex items-center justify-between gap-3 text-xs font-medium text-muted-foreground">
              <span>{t('screen.rules.preview.title')}</span>
              <span className="font-mono tabular-nums text-foreground">{plan && plan.sizes.length > 0 ? plan.sizes.join(' · ') : '—'}</span>
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-center">
              <div className="rounded border border-border bg-background py-2">
                <div className="text-xl font-bold tabular-nums text-foreground">{plan ? plan.sizes.length : '—'}</div>
                <div className="text-[10px] text-muted-foreground">{t('screen.rules.preview.groups')}</div>
              </div>
              <div className="rounded border border-border bg-background py-2">
                <div className="text-xl font-bold tabular-nums text-foreground">{plan ? plan.matches : '—'}</div>
                <div className="text-[10px] text-muted-foreground">{t('screen.rules.preview.matches')}</div>
              </div>
            </div>
          </div>

          {failure && (
            <p className="admin-field-error" role="alert">
              {failure}
            </p>
          )}

          {/* Footer */}
          <div className="admin-dialog-actions border-t border-border pt-4">
            <button type="button" className="admin-text-button" onClick={onClose} disabled={busy}>
              {t('screen.rule.cancel')}
            </button>
            <button type="submit" className="admin-primary-button" disabled={busy}>
              <Check aria-hidden="true" />
              <span>{t('screen.rule.save')}</span>
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
