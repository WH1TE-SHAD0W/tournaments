import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ArrowDownUp, CircleAlert, Combine, Pencil, Shuffle, SlidersHorizontal, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { OffReason } from './OffReason';
import { RulesDialog } from './RulesDialog';
import { StageControl } from './StageControl';
import type { RulesChange } from './rules-model';
import {
  checkName,
  deleteBlockReason,
  divisionCardId,
  divisionMonogram,
  OPEN_END_AGE,
  hasLockedGroups,
  isDivisionClosed,
  isOpenEnd,
  isTooSmall,
  splitMoveCount,
  type AdminDivision,
  type DivisionMembers,
  type FormProblem,
} from './divisions-model';

export type ActionKind = 'rename' | 'split' | 'merge' | 'rule';

/** The card's quick row from the timeline design (#1115): age inputs, "Zlúčiť M+Ž" and delete. Only for a division in the pool. */
export interface QuickActions {
  /** A typed age, saved like a dragged edge (DIV-001 item 4: neighbours on the same edge move too). False when nothing is sent. */
  onAge: (side: 'left' | 'right', age: number) => boolean;
  /** The division of the other sex this one would merge with; undefined when there is none. */
  sexPartnerName?: string;
  onMergeSex: (triggerId: string) => void;
  /** Delete is offered only for an empty division (see `canDeleteDivision`). */
  canDelete: boolean;
  onDelete: (triggerId: string) => void;
}

/** The text of each reason the card's delete is off (#1211). */
const DELETE_REASON = {
  loading: 'screen.quick.deleteLoading',
  failed: 'screen.quick.deleteFailed',
  players: 'screen.quick.deleteBlocked',
} as const;

/** Pause before the merge confirmation can be sent (see MergeForm). */
const CONFIRM_ARM_MS = 600;

interface CardProps {
  division: AdminDivision;
  /** Undefined while the players are loading or after they failed: no count and no warning is shown then. */
  members?: DivisionMembers;
  /**
   * DIV-001 item 7: the players the division's age range covers, shown as its count and used by the too-small warning
   * (the share is passed ready). The merge form and the rules pop-up keep the stored placement (`members`).
   */
  rangeCount?: number;
  /** Of `rangeCount`, those who may advance to a bracket (no club player). */
  rangeEligible?: number;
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
  /** The rules pop-up's save (#1116): age and sex rule, group sizing and best-of. */
  onRule: (change: RulesChange) => void;
  /** The text of a refused or lost rules save that keeps the pop-up open, or null. */
  ruleFailure: string | null;
  /** The stage move of this division is on its way: only this card's stage button is off (DIV-004 AC4). */
  stageBusy: boolean;
  onOpenStage: (triggerId: string) => void;
  /** The division's colour (a theme variable by list place, the same as on the timeline). */
  colour: string;
  /** The division's share of all active players in percent; undefined while the count is not known. */
  share?: number;
  quick?: QuickActions;
}

/**
 * One division on the list: its name, age rule, active player count, the too-small warning and its actions
 * (DIV-002 AC4, DIV-003 AC1, DIV-001 AC2). A division that has left `pool` shows its state and no actions.
 */
export function DivisionCard({ division, members, rangeCount, rangeEligible, membersFailed, otherNames, targets, openKind, busy, onOpen, onClose, onRename, onSplit, onMerge, onRule, ruleFailure, stageBusy, onOpenStage , colour, share, quick }: CardProps) {
  const { t } = useTranslation('divisions');
  // The name is the region's label, not the heading: the heading is replaced while the rename form is open.
  const closed = isDivisionClosed(division);
  // DIV-003 AC1 (#794): a started division keeps its rename until the groups lock; split, merge and the rule stay closed.
  const renameOpen = !hasLockedGroups(division);
  // DIV-005 item 5: the rules window stays reachable after the start, for the one-group playoff alone, until the
  // bracket is confirmed (stage `playoffs`) or the division is completed.
  const playoffOpen = division.stage === 'started' || division.stage === 'group_stage';
  const shownKind = closed ? ((renameOpen && openKind === 'rename') || (playoffOpen && openKind === 'rule') ? openKind : null) : openKind;
  const shownCount = members === undefined ? undefined : (rangeCount ?? members.active);
  const small = shownCount !== undefined && isTooSmall(shownCount) && !closed;
  const sex = t(`screen.sex.${division.sexRule}`);
  // A stored upper age of 120 is "no upper limit", so the caption never reads "65–120" as a rule.
  const caption = isOpenEnd(division)
    ? t('screen.ageSexOpen', { min: division.minAge, sex })
    : t('screen.ageSex', { min: division.minAge, max: division.maxAge, sex });
  const triggerId = (kind: ActionKind | 'stage' | 'delete' | 'mergeSex') => `division-${division.id}-${kind}`;
  const membersKnown = members !== undefined;
  // The delete hint only when the players are known and there are some (while they load, the bin is just off).
  const deleteBlocked = quick !== undefined && !quick.canDelete && members !== undefined && members.everyone > 0;
  // #1211: why each quick action is off, shown in a small bubble on hover and focus. A busy card (a save on its way)
  // only greys the buttons out for a moment and gives no reason.
  const deleteBlock = quick === undefined || quick.canDelete ? null : (deleteBlockReason(members, membersFailed) ?? 'loading');
  // (The screen's count may lag this card's: an off bin always has a reason, so it never becomes clickable here.)
  const deleteReason = deleteBlock === null ? null : t(DELETE_REASON[deleteBlock]);
  const mergeSexReason = quick?.sexPartnerName === undefined ? t('screen.quick.noPartner') : null;

  return (
    <section id={divisionCardId(division.id)} tabIndex={-1} className={`admin-division-card ${small ? 'division-small' : ''}`} aria-label={division.name}>
      <div className="admin-division-card-main">
        <span className="admin-division-badge admin-division-badge-coloured" style={{ ['--badge-colour' as string]: colour }} aria-hidden="true">
          {divisionMonogram(division.name)}
        </span>
        <div className="admin-division-copy">
          <span className="admin-division-kind">{t('screen.card.kind')}</span>
          {shownKind === 'rename' ? (
            <RenameForm divisionId={division.id} initial={division.name} taken={otherNames} busy={busy} onSubmit={onRename} onClose={onClose} />
          ) : (
            <h3>{division.name}</h3>
          )}
          <span className="admin-division-caption">{share === undefined ? caption : t('screen.captionShare', { caption, pct: share })}</span>
        </div>
        <div className="admin-division-player-count">
          {members ? (
            <>
              <strong>{shownCount}</strong>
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

      {/* Everything below the header and the warning sits at the card's foot, so the cards of a row line up and a card
          without a warning keeps that space empty. */}
      <div className="admin-division-card-bottom">
        {closed && (
          <p className="admin-division-locked" role="note">
            {hasLockedGroups(division) ? t(playoffOpen ? 'screen.lockedPlayoffOpen' : 'screen.locked') : t('screen.startedNameOpen')}
          </p>
        )}
        {(!closed || renameOpen || playoffOpen) && (
          shownKind !== 'rename' && (
            <div className="admin-division-actions">
              {shownKind === 'split' ? (
                <SplitForm divisionId={division.id} movableCount={members?.movable.length ?? 0} taken={[...otherNames, division.name]} busy={busy} onSubmit={onSplit} onClose={onClose} />
              ) : shownKind === 'merge' && members ? (
                <MergeForm divisionId={division.id} sourceName={division.name} activeCount={members.active} totalCount={members.everyone} targets={targets} busy={busy} onSubmit={onMerge} onClose={onClose} />
              ) : (
                <>
                  {renameOpen && (
                    <button id={triggerId('rename')} type="button" className="admin-action-button" disabled={busy} onClick={() => onOpen('rename', triggerId('rename'))}>
                      <Pencil aria-hidden="true" />
                      {t('screen.actions.rename')}
                    </button>
                  )}
                  {(!closed || playoffOpen) && (
                    <button id={triggerId('rule')} type="button" className="admin-action-button" disabled={busy} onClick={() => onOpen('rule', triggerId('rule'))}>
                      <SlidersHorizontal aria-hidden="true" />
                      {t('screen.actions.rule')}
                    </button>
                  )}
                  {!closed && (
                    <>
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

        {shownKind === 'rule' && (
          <RulesDialog
            division={division}
            caption={caption}
            activeCount={shownCount}
            eligibleCount={rangeEligible ?? members?.eligible}
            busy={busy}
            failure={ruleFailure}
            onSubmit={onRule}
            onClose={onClose}
          />
        )}

        {!closed && shownKind === null && quick && (
          <div className="admin-division-quick">
            <div className="admin-division-quick-ages">
              <AgeInput key={`min-${division.minAge}`} label={t('screen.quick.minAge')} name={division.name} value={division.minAge} busy={busy} onCommit={(age) => quick.onAge('left', age)} />
              <AgeInput key={`max-${division.maxAge}`} label={t('screen.quick.maxAge')} name={division.name} value={division.maxAge} busy={busy} onCommit={(age) => quick.onAge('right', age)} />
            </div>
            <div className="admin-division-quick-actions">
              {division.sexRule !== 'any' && (
                // The accessible name starts with the visible text (WCAG 2.5.3); the reason it is off is its description.
                // Off for a reason, it stays focusable (aria-disabled) so its bubble can show; a click then does nothing.
                <OffReason tipId={`${triggerId('mergeSex')}-why`} reason={mergeSexReason}>
                  <button
                    id={triggerId('mergeSex')}
                    type="button"
                    className="admin-action-button"
                    disabled={busy}
                    aria-disabled={mergeSexReason !== null ? true : undefined}
                    title={mergeSexReason === null ? t('timeline.edit.mergeSexTitle') : undefined}
                    aria-label={quick.sexPartnerName === undefined ? undefined : t('screen.quick.mergeSexLabel', { a: division.name, b: quick.sexPartnerName })}
                    aria-describedby={mergeSexReason !== null ? `${triggerId('mergeSex')}-why` : undefined}
                    onClick={() => {
                      if (mergeSexReason === null) quick.onMergeSex(triggerId('mergeSex'));
                    }}
                  >
                    <Combine aria-hidden="true" />
                    <span>{t('timeline.edit.mergeSex')}</span>
                  </button>
                </OffReason>
              )}
              <OffReason tipId={`${triggerId('delete')}-why`} reason={deleteReason}>
                <button
                  id={triggerId('delete')}
                  type="button"
                  className="admin-icon-button admin-danger-icon"
                  disabled={busy}
                  aria-disabled={deleteReason !== null ? true : undefined}
                  title={deleteReason === null ? t('screen.quick.delete') : undefined}
                  aria-label={t('screen.quick.deleteLabel', { name: division.name })}
                  aria-describedby={deleteReason !== null ? `${triggerId('delete')}-why` : undefined}
                  onClick={() => {
                    if (deleteReason === null) quick.onDelete(triggerId('delete'));
                  }}
                >
                  <Trash2 aria-hidden="true" />
                </button>
              </OffReason>
            </div>
            {deleteBlocked && (
              <p className="admin-division-quick-hint">
                {t('screen.quick.deleteBlocked')}
              </p>
            )}
          </div>
        )}

        <StageControl division={division} busy={stageBusy} triggerId={triggerId('stage')} onOpen={() => onOpenStage(triggerId('stage'))} />
      </div>
    </section>
  );
}

/**
 * "Od veku" / "Do veku" on the card (#1115, the design's inline inputs): the typed age is saved when the field is left or
 * Enter is pressed, if it is a whole number from 0 to 120 that differs from the saved one; otherwise the field goes back.
 */
function AgeInput({ label, name, value, busy, onCommit }: { label: string; name: string; value: number; busy: boolean; onCommit: (age: number) => boolean }) {
  const { t } = useTranslation('divisions');
  const [typed, setTyped] = useState(String(value));
  // The age already sent: Enter then the blur while it saves must not send it twice. The field is remounted with the
  // saved value (its key), which clears this.
  const sent = useRef<number | null>(null);
  // A save that ends without changing this age (refused or failed: no remount) puts the saved age back.
  const wasBusy = useRef(busy);
  useEffect(() => {
    if (wasBusy.current && !busy && sent.current !== null) {
      sent.current = null;
      setTyped(String(value));
    }
    wasBusy.current = busy;
  }, [busy, value]);
  const commit = () => {
    const age = Number(typed);
    if (busy || sent.current === age) return;
    if (typed.trim() === '' || !Number.isInteger(age) || age < 0 || age > OPEN_END_AGE || age === value) {
      setTyped(String(value));
      return;
    }
    sent.current = age;
    if (!onCommit(age)) {
      // Nothing was sent (a started neighbour holds the edge, or the age cannot move): the field goes back.
      sent.current = null;
      setTyped(String(value));
    }
  };
  return (
    <label className="admin-division-quick-age">
      <span>{label}</span>
      <input
        type="number"
        inputMode="numeric"
        min={0}
        max={OPEN_END_AGE}
        value={typed}
        disabled={busy}
        aria-label={t('screen.quick.ageLabel', { name, label })}
        onChange={(event) => setTyped(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commit();
          } else if (event.key === 'Escape') {
            setTyped(String(value));
          }
        }}
      />
    </label>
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
