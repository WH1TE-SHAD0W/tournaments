import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ArrowDownUp, CircleAlert, Pencil, Shuffle, SlidersHorizontal, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { StageControl } from './StageControl';
import {
  checkName,
  checkRule,
  divisionCardId,
  hasLockedGroups,
  isDivisionClosed,
  isOpenEnd,
  isTooSmall,
  OPEN_END_AGE,
  ruleChange,
  splitMoveCount,
  type AdminDivision,
  type DivisionMembers,
  type FormProblem,
  type RuleChange,
  type RuleProblem,
  type RuleValues,
} from './divisions-model';

export type ActionKind = 'rename' | 'split' | 'merge' | 'rule';

/** Pause before the merge confirmation can be sent (see MergeForm). */
const CONFIRM_ARM_MS = 600;

interface CardProps {
  division: AdminDivision;
  /** Undefined while the players are loading or after they failed: no count and no warning is shown then. */
  members?: DivisionMembers;
  membersFailed: boolean;
  /** Names of the other divisions: a rename or split may not repeat them (case is ignored). */
  otherNames: string[];
  /** Other divisions whose groups are not closed: the only possible merge targets. */
  targets: AdminDivision[];
  openKind: ActionKind | null;
  busy: boolean;
  onOpen: (kind: ActionKind, triggerId: string) => void;
  onClose: () => void;
  onRename: (name: string) => void;
  onSplit: (name: string) => void;
  onMerge: (targetId: string) => void;
  onRule: (change: RuleChange) => void;
  /** The stage move of this division is on its way: only this card's stage button is off (DIV-004 AC4). */
  stageBusy: boolean;
  onOpenStage: (triggerId: string) => void;
}

/**
 * One division on the list: its name, age rule, active player count, the too-small warning and its actions
 * (DIV-002 AC4, DIV-003 AC1, DIV-001 AC2). A division that has left `pool` shows its state and no actions.
 */
export function DivisionCard({ division, members, membersFailed, otherNames, targets, openKind, busy, onOpen, onClose, onRename, onSplit, onMerge, onRule, stageBusy, onOpenStage }: CardProps) {
  const { t } = useTranslation('divisions');
  // The name is the region's label, not the heading: the heading is replaced while the rename form is open.
  const closed = isDivisionClosed(division);
  // DIV-003 AC1 (#794): a started division keeps its rename until the groups lock; split, merge and the rule stay closed.
  const renameOpen = !hasLockedGroups(division);
  const shownKind = closed ? (renameOpen && openKind === 'rename' ? 'rename' : null) : openKind;
  const small = members !== undefined && isTooSmall(members.active) && !closed;
  const sex = t(`screen.sex.${division.sexRule}`);
  // A stored upper age of 120 is "no upper limit", so the caption never reads "65–120" as a rule.
  const caption = isOpenEnd(division)
    ? t('screen.ageSexOpen', { min: division.minAge, sex })
    : t('screen.ageSex', { min: division.minAge, max: division.maxAge, sex });
  const triggerId = (kind: ActionKind | 'stage') => `division-${division.id}-${kind}`;
  const membersKnown = members !== undefined;

  return (
    <section id={divisionCardId(division.id)} tabIndex={-1} className={`admin-division-card ${small ? 'division-small' : ''}`} aria-label={division.name}>
      <div className="admin-division-card-main">
        <span className="admin-division-badge" aria-hidden="true">
          {division.name.slice(0, 1).toLocaleUpperCase('sk')}
        </span>
        <div className="admin-division-copy">
          <span className="admin-division-kind">{t('screen.card.kind')}</span>
          {shownKind === 'rename' ? (
            <RenameForm divisionId={division.id} initial={division.name} taken={otherNames} busy={busy} onSubmit={onRename} onClose={onClose} />
          ) : (
            <h3>{division.name}</h3>
          )}
          <span className="admin-division-caption">{caption}</span>
        </div>
        <div className="admin-division-player-count">
          {members ? (
            <>
              <strong>{members.active}</strong>
              <span>{t('screen.card.playerCount')}</span>
            </>
          ) : (
            <span className="admin-division-count-note">{membersFailed ? t('screen.members.unavailable') : t('screen.members.loading')}</span>
          )}
        </div>
      </div>

      {small && (
        <div className="admin-small-warning" role="status">
          <CircleAlert aria-hidden="true" />
          <span>
            <strong>{t('screen.small.title')}</strong> {t('screen.small.detail')}
          </span>
        </div>
      )}

      {closed && (
        <p className="admin-division-locked" role="note">
          {hasLockedGroups(division) ? t('screen.locked') : t('screen.startedNameOpen')}
        </p>
      )}
      {(!closed || renameOpen) && (
        shownKind !== 'rename' && (
          <div className="admin-division-actions">
            {shownKind === 'split' ? (
              <SplitForm divisionId={division.id} movableCount={members?.movable.length ?? 0} taken={[...otherNames, division.name]} busy={busy} onSubmit={onSplit} onClose={onClose} />
            ) : shownKind === 'merge' && members ? (
              <MergeForm divisionId={division.id} sourceName={division.name} activeCount={members.active} totalCount={members.everyone} targets={targets} busy={busy} onSubmit={onMerge} onClose={onClose} />
            ) : shownKind === 'rule' ? (
              <RuleForm division={division} busy={busy} onSubmit={onRule} onClose={onClose} />
            ) : (
              <>
                <button id={triggerId('rename')} type="button" className="admin-action-button" disabled={busy} onClick={() => onOpen('rename', triggerId('rename'))}>
                  <Pencil aria-hidden="true" />
                  {t('screen.actions.rename')}
                </button>
                {!closed && (
                  <>
                    <button id={triggerId('rule')} type="button" className="admin-action-button" disabled={busy} onClick={() => onOpen('rule', triggerId('rule'))}>
                      <SlidersHorizontal aria-hidden="true" />
                      {t('screen.actions.rule')}
                    </button>
                    <button id={triggerId('split')} type="button" className="admin-action-button" disabled={busy || !membersKnown} onClick={() => onOpen('split', triggerId('split'))}>
                      <ArrowDownUp aria-hidden="true" />
                      {t('screen.actions.split')}
                    </button>
                    <button id={triggerId('merge')} type="button" className="admin-action-button" disabled={busy || !membersKnown} onClick={() => onOpen('merge', triggerId('merge'))}>
                      <Shuffle aria-hidden="true" />
                      {t('screen.actions.merge')}
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        )
      )}

      <StageControl division={division} busy={stageBusy} triggerId={triggerId('stage')} onOpen={() => onOpenStage(triggerId('stage'))} />
    </section>
  );
}

/** Escape closes an open inline form, as it would a dialog. */
function escapeCloses(onClose: () => void) {
  return (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    }
  };
}

function RenameForm({ divisionId, initial, taken, busy, onSubmit, onClose }: { divisionId: string; initial: string; taken: string[]; busy: boolean; onSubmit: (name: string) => void; onClose: () => void }) {
  const { t } = useTranslation('divisions');
  const [name, setName] = useState(initial);
  const [problem, setProblem] = useState<FormProblem | null>(null);
  const errorId = `rename-${divisionId}-error`;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found = checkName(name, taken, 'duplicateName');
    setProblem(found);
    if (found) return;
    onSubmit(name.trim());
  };
  return (
    <form className="admin-inline-edit" onSubmit={submit} onKeyDown={escapeCloses(onClose)} noValidate>
      <label className="sr-only" htmlFor={`rename-${divisionId}`}>
        {t('screen.rename.label', { name: initial })}
      </label>
      <input
        id={`rename-${divisionId}`}
        autoFocus
        value={name}
        onChange={(event) => setName(event.target.value)}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? errorId : undefined}
      />
      <button className="admin-small-primary" type="submit" disabled={busy}>
        {t('screen.rename.save')}
      </button>
      <button className="admin-icon-button" type="button" aria-label={t('screen.rename.cancel')} onClick={onClose}>
        <X aria-hidden="true" />
      </button>
      {problem && (
        <p id={errorId} className="admin-field-error" role="alert">
          {t(`screen.validation.${problem}`)}
        </p>
      )}
    </form>
  );
}

function SplitForm({ divisionId, movableCount, taken, busy, onSubmit, onClose }: { divisionId: string; movableCount: number; taken: string[]; busy: boolean; onSubmit: (name: string) => void; onClose: () => void }) {
  const { t } = useTranslation('divisions');
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<FormProblem | null>(null);
  const canSplit = movableCount >= 2;
  const errorId = `split-${divisionId}-error`;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found = checkName(name, taken, 'duplicateNewName');
    setProblem(found);
    if (found) return;
    onSubmit(name.trim());
  };
  const id = `split-${divisionId}`;
  return (
    <form className="admin-action-inline" onSubmit={submit} onKeyDown={escapeCloses(onClose)} noValidate>
      <label className="sr-only" htmlFor={id}>
        {t('screen.split.label')}
      </label>
      <input id={id} value={name} onChange={(event) => setName(event.target.value)} autoFocus aria-invalid={problem ? true : undefined} aria-describedby={problem ? errorId : undefined} />
      <button className="admin-small-primary" type="submit" disabled={busy || !canSplit}>
        {t('screen.split.submit')}
      </button>
      <button className="admin-text-button" type="button" onClick={onClose}>
        {t('screen.split.cancel')}
      </button>
      <p className="admin-field-hint">{canSplit ? t('screen.split.hint', { moves: t('screen.split.moves', { count: splitMoveCount(movableCount) }) }) : t('screen.split.tooFew')}</p>
      {problem && (
        <p id={errorId} className="admin-field-error" role="alert">
          {t(`screen.validation.${problem}`)}
        </p>
      )}
    </form>
  );
}

/**
 * Merging takes two steps: the choice of the target shows a confirmation that names the source, the target and the
 * number of players, and only the confirmation sends the request. A second tap on the first step sends nothing.
 */
function MergeForm({
  divisionId,
  sourceName,
  activeCount,
  totalCount,
  targets,
  busy,
  onSubmit,
  onClose,
}: {
  divisionId: string;
  sourceName: string;
  /** Active players: the number on the card. */
  activeCount: number;
  /** Every player of the source, withdrawn ones included: the number a merge moves. */
  totalCount: number;
  targets: AdminDivision[];
  busy: boolean;
  onSubmit: (targetId: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('divisions');
  const [targetId, setTargetId] = useState('');
  const [problem, setProblem] = useState<FormProblem | 'targetRequired' | null>(null);
  const [confirming, setConfirming] = useState(false);
  // The confirm button is armed only after a short pause, so a quick second tap on the first step cannot confirm the merge.
  const [armed, setArmed] = useState(false);
  const confirmTextRef = useRef<HTMLParagraphElement>(null);
  const target = targets.find((item) => item.id === targetId);
  const targetExists = target !== undefined;

  useEffect(() => {
    if (!confirming) return;
    const timer = setTimeout(() => setArmed(true), CONFIRM_ARM_MS);
    return () => {
      clearTimeout(timer);
      setArmed(false);
    };
  }, [confirming]);

  // The chosen target left the list (a reload): the choice and any confirmation for it are cleared. Adjusting state
  // during render, not in an effect, so the form never shows a confirmation for a target that is gone.
  if (targetId !== '' && !targetExists) {
    setTargetId('');
    setConfirming(false);
  }

  const confirmShown = confirming && targetExists;
  // The focus moves to the confirmation text when it opens; Escape on it closes the form (escapeCloses).
  useEffect(() => {
    if (confirmShown) confirmTextRef.current?.focus();
  }, [confirmShown]);

  const moved = t('screen.merge.movePlayers', { count: totalCount });
  const others = totalCount !== activeCount ? ` ${t('screen.merge.withOthers')}` : '';

  if (targets.length === 0) {
    return (
      <form className="admin-action-inline" onKeyDown={escapeCloses(onClose)}>
        <p className="admin-field-hint">{t('screen.merge.none')}</p>
        <button className="admin-text-button" type="button" onClick={onClose}>
          {t('screen.merge.cancel')}
        </button>
      </form>
    );
  }

  if (confirming && target) {
    return (
      <form key="confirm" className="admin-action-inline" onSubmit={(event) => event.preventDefault()} onKeyDown={escapeCloses(onClose)}>
        <p ref={confirmTextRef} tabIndex={-1} className="admin-field-hint" role="status">
          {t('screen.merge.confirm', { source: sourceName, target: target.name, moved, others })}
        </p>
        <button className="admin-small-primary" type="button" disabled={busy || !armed} onClick={() => onSubmit(target.id)}>
          {t('screen.merge.confirmSubmit')}
        </button>
        <button className="admin-text-button" type="button" onClick={() => setConfirming(false)}>
          {t('screen.merge.cancel')}
        </button>
      </form>
    );
  }

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (targetId === '') return setProblem('targetRequired');
    setProblem(null);
    setConfirming(true);
  };
  const errorId = `merge-${divisionId}-error`;
  return (
    <form key="pick" className="admin-action-inline" onSubmit={submit} onKeyDown={escapeCloses(onClose)} noValidate>
      <label className="sr-only" htmlFor={`merge-${divisionId}`}>
        {t('screen.merge.label')}
      </label>
      <select
        id={`merge-${divisionId}`}
        value={targetId}
        onChange={(event) => {
          setTargetId(event.target.value);
          setConfirming(false);
        }}
        autoFocus
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? errorId : undefined}
      >
        <option value="">{t('screen.merge.placeholder')}</option>
        {targets.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
          </option>
        ))}
      </select>
      <button className="admin-small-primary" type="submit" disabled={busy}>
        {t('screen.merge.submit')}
      </button>
      <button className="admin-text-button" type="button" onClick={onClose}>
        {t('screen.merge.cancel')}
      </button>
      <p className="admin-field-hint">{t('screen.merge.hint')}</p>
      {problem && (
        <p id={errorId} className="admin-field-error" role="alert">
          {t(`screen.validation.${problem}`)}
        </p>
      )}
    </form>
  );
}

/**
 * DIV-001 AC2: the age range and sex rule of a division. The layout is the prototype's AgeBandEditor row (the labelled
 * "OD VEKU" and "DO VEKU" fields, the open-end text), with a sex select and a checkbox for the open end added.
 *
 * The form always shows what will be stored: `seen` is the server's value as this form last heard it, and it follows
 * every refetch of the division. A field the admin has typed in keeps what was typed; a field not touched follows the
 * server. Only the fields that differ from `seen` are sent, so a lost answer or another admin's change is not overwritten.
 */
function RuleForm({ division, busy, onSubmit, onClose }: { division: AdminDivision; busy: boolean; onSubmit: (change: RuleChange) => void; onClose: () => void }) {
  const { t } = useTranslation('divisions');
  const { minAge: storedMin, maxAge: storedMax, sexRule: storedSex } = division;
  const seen = useRef<RuleValues>({ minAge: storedMin, maxAge: storedMax, sexRule: storedSex });
  const touched = useRef({ min: false, max: false, sex: false });
  const [minText, setMinText] = useState(String(storedMin));
  const [openEnd, setOpenEnd] = useState(isOpenEnd({ maxAge: storedMax }));
  const [maxText, setMaxText] = useState(isOpenEnd({ maxAge: storedMax }) ? '' : String(storedMax));
  const [sexRule, setSexRule] = useState<RuleValues['sexRule']>(storedSex);
  const [problem, setProblem] = useState<RuleProblem | null>(null);
  const errorId = `rule-${division.id}-error`;
  const minId = `rule-${division.id}-min`;
  const maxId = `rule-${division.id}-max`;
  const sexId = `rule-${division.id}-sex`;

  // The division changed (a refetch after a save, a lost answer, or another admin): untouched fields follow it.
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

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const found = checkRule({ minAge: minText, maxAge: maxText, openEnd });
    setProblem(found);
    if (found) return;
    onSubmit(ruleChange({ minAge: Number(minText.trim()), maxAge: openEnd ? OPEN_END_AGE : Number(maxText.trim()), sexRule }, seen.current));
  };
  const invalid = problem !== null;
  const describedBy = invalid ? errorId : undefined;

  return (
    <form className="admin-rule-form" onSubmit={submit} onKeyDown={escapeCloses(onClose)} noValidate>
      <fieldset className="admin-rule-fields">
        <legend className="sr-only">{t('screen.rule.label', { name: division.name })}</legend>
        <label className="admin-rule-field" htmlFor={minId}>
          <span>{t('screen.rule.from')}</span>
          <input id={minId} type="number" inputMode="numeric" min={0} max={OPEN_END_AGE} value={minText} autoFocus onChange={(event) => { touched.current.min = true; setMinText(event.target.value); }} aria-invalid={invalid || undefined} aria-describedby={describedBy} />
        </label>
        {openEnd ? (
          <div className="admin-rule-field">
            <span>{t('screen.rule.to')}</span>
            <div className="admin-age-open-end">{t('screen.rule.openEnd')}</div>
          </div>
        ) : (
          <label className="admin-rule-field" htmlFor={maxId}>
            <span>{t('screen.rule.to')}</span>
            <input id={maxId} type="number" inputMode="numeric" min={0} max={OPEN_END_AGE} value={maxText} onChange={(event) => { touched.current.max = true; setMaxText(event.target.value); }} aria-invalid={invalid || undefined} aria-describedby={describedBy} />
          </label>
        )}
        <label className="admin-rule-check">
          <input type="checkbox" checked={openEnd} onChange={(event) => { touched.current.max = true; setOpenEnd(event.target.checked); setProblem(null); }} />
          <span>{t('screen.rule.openEnd')}</span>
        </label>
        <label className="admin-rule-field" htmlFor={sexId}>
          <span>{t('screen.rule.sex')}</span>
          <select id={sexId} value={sexRule} onChange={(event) => { touched.current.sex = true; setSexRule(event.target.value as RuleValues['sexRule']); }}>
            <option value="any">{t('screen.sex.any')}</option>
            <option value="male">{t('screen.sex.male')}</option>
            <option value="female">{t('screen.sex.female')}</option>
          </select>
        </label>
      </fieldset>
      {problem && (
        <p id={errorId} className="admin-field-error" role="alert">
          {t(`screen.validation.${problem}`)}
        </p>
      )}
      <p className="admin-field-hint">{t('screen.rule.note')}</p>
      <div className="admin-rule-actions">
        <button className="admin-small-primary" type="submit" disabled={busy}>
          {t('screen.rule.save')}
        </button>
        <button className="admin-text-button" type="button" onClick={onClose}>
          {t('screen.rule.cancel')}
        </button>
      </div>
    </form>
  );
}
