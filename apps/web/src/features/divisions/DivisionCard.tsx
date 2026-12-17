import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { ArrowDownUp, CircleAlert, Pencil, Shuffle, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { isDivisionLocked, isTooSmall, type AdminDivision, type FormProblem } from './divisions-model';

export type ActionKind = 'rename' | 'split' | 'merge';

interface CardProps {
  division: AdminDivision;
  memberCount: number;
  /** Other divisions whose groups are not locked: the only possible merge targets. */
  targets: AdminDivision[];
  openKind: ActionKind | null;
  busy: boolean;
  onOpen: (kind: ActionKind, triggerId: string) => void;
  onClose: () => void;
  onRename: (name: string) => void;
  onSplit: (name: string) => void;
  onMerge: (targetId: string) => void;
}

/** One division on the list: its name, age rule, player count, the too-small warning and its actions (DIV-002 AC4, DIV-003 AC1). */
export function DivisionCard({ division, memberCount, targets, openKind, busy, onOpen, onClose, onRename, onSplit, onMerge }: CardProps) {
  const { t } = useTranslation('divisions');
  const locked = isDivisionLocked(division);
  const small = isTooSmall(memberCount);
  const sex = t(`screen.sex.${division.sexRule}`);
  const triggerId = (kind: ActionKind) => `division-${division.id}-${kind}`;

  // The name is the region's label, not the heading: the heading is replaced while the rename form is open.
  return (
    <section className={`admin-division-card ${small ? 'division-small' : ''}`} aria-label={division.name}>
      <div className="admin-division-card-main">
        <span className="admin-division-badge" aria-hidden="true">
          {division.name.slice(0, 1).toLocaleUpperCase('sk')}
        </span>
        <div className="admin-division-copy">
          <span className="admin-division-kind">{t('screen.card.kind')}</span>
          {openKind === 'rename' ? (
            <RenameForm key="rename" divisionId={division.id} initial={division.name} busy={busy} onSubmit={onRename} onClose={onClose} />
          ) : (
            <h3>{division.name}</h3>
          )}
          <span className="admin-division-caption">{t('screen.ageSex', { min: division.minAge, max: division.maxAge, sex })}</span>
        </div>
        <div className="admin-division-player-count">
          <strong>{memberCount}</strong>
          <span>{t('screen.card.playerCount')}</span>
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

      {locked ? (
        <p className="admin-division-locked" role="note">
          {t('screen.locked')}
        </p>
      ) : (
        openKind !== 'rename' && (
          <div className="admin-division-actions">
            {openKind === 'split' ? (
              <SplitForm key="split" divisionId={division.id} memberCount={memberCount} sourceName={division.name} busy={busy} onSubmit={onSplit} onClose={onClose} />
            ) : openKind === 'merge' ? (
              <MergeForm key="merge" divisionId={division.id} targets={targets} busy={busy} onSubmit={onMerge} onClose={onClose} />
            ) : (
              <>
                <button id={triggerId('rename')} type="button" className="admin-action-button" disabled={busy} onClick={() => onOpen('rename', triggerId('rename'))}>
                  <Pencil aria-hidden="true" />
                  {t('screen.actions.rename')}
                </button>
                <button id={triggerId('split')} type="button" className="admin-action-button" disabled={busy} onClick={() => onOpen('split', triggerId('split'))}>
                  <ArrowDownUp aria-hidden="true" />
                  {t('screen.actions.split')}
                </button>
                <button id={triggerId('merge')} type="button" className="admin-action-button" disabled={busy} onClick={() => onOpen('merge', triggerId('merge'))}>
                  <Shuffle aria-hidden="true" />
                  {t('screen.actions.merge')}
                </button>
              </>
            )}
          </div>
        )
      )}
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

function RenameForm({ divisionId, initial, busy, onSubmit, onClose }: { divisionId: string; initial: string; busy: boolean; onSubmit: (name: string) => void; onClose: () => void }) {
  const { t } = useTranslation('divisions');
  const [name, setName] = useState(initial);
  const [problem, setProblem] = useState<FormProblem | null>(null);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (name.trim() === '') return setProblem('nameRequired');
    setProblem(null);
    onSubmit(name.trim());
  };
  return (
    <form className="admin-inline-edit" onSubmit={submit} onKeyDown={escapeCloses(onClose)} noValidate>
      <label className="sr-only" htmlFor={`rename-${divisionId}`}>
        {t('screen.rename.label', { name: initial })}
      </label>
      <input id={`rename-${divisionId}`} autoFocus value={name} onChange={(event) => setName(event.target.value)} aria-invalid={problem ? true : undefined} aria-describedby={problem ? `rename-${divisionId}-error` : undefined} />
      <button className="admin-small-primary" type="submit" disabled={busy}>
        {t('screen.rename.save')}
      </button>
      <button className="admin-icon-button" type="button" aria-label={t('screen.rename.cancel')} onClick={onClose}>
        <X aria-hidden="true" />
      </button>
      {problem && (
        <p id={`rename-${divisionId}-error`} className="admin-field-error" role="alert">
          {t(`screen.validation.${problem}`)}
        </p>
      )}
    </form>
  );
}

function SplitForm({ divisionId, memberCount, sourceName, busy, onSubmit, onClose }: { divisionId: string; memberCount: number; sourceName: string; busy: boolean; onSubmit: (name: string) => void; onClose: () => void }) {
  const { t } = useTranslation('divisions');
  const [name, setName] = useState(`${sourceName} 2`);
  const [problem, setProblem] = useState<FormProblem | null>(null);
  const canSplit = memberCount >= 2;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (name.trim() === '') return setProblem('nameRequired');
    setProblem(null);
    onSubmit(name.trim());
  };
  const id = `split-${divisionId}`;
  return (
    <form className="admin-action-inline" onSubmit={submit} onKeyDown={escapeCloses(onClose)} noValidate>
      <label className="sr-only" htmlFor={id}>
        {t('screen.split.label')}
      </label>
      <input id={id} value={name} onChange={(event) => setName(event.target.value)} aria-invalid={problem ? true : undefined} autoFocus />
      <button className="admin-small-primary" type="submit" disabled={busy || !canSplit}>
        {t('screen.split.submit')}
      </button>
      <button className="admin-text-button" type="button" onClick={onClose}>
        {t('screen.split.cancel')}
      </button>
      <p className="admin-field-hint">{canSplit ? t('screen.split.hint') : t('screen.split.tooFew')}</p>
      {problem && (
        <p className="admin-field-error" role="alert">
          {t(`screen.validation.${problem}`)}
        </p>
      )}
    </form>
  );
}

function MergeForm({ divisionId, targets, busy, onSubmit, onClose }: { divisionId: string; targets: AdminDivision[]; busy: boolean; onSubmit: (targetId: string) => void; onClose: () => void }) {
  const { t } = useTranslation('divisions');
  const [targetId, setTargetId] = useState(targets[0]?.id ?? '');
  const [problem, setProblem] = useState<FormProblem | 'targetRequired' | null>(null);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (targetId === '') return setProblem('targetRequired');
    setProblem(null);
    onSubmit(targetId);
  };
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
  return (
    <form className="admin-action-inline" onSubmit={submit} onKeyDown={escapeCloses(onClose)} noValidate>
      <label className="sr-only" htmlFor={`merge-${divisionId}`}>
        {t('screen.merge.label')}
      </label>
      <select id={`merge-${divisionId}`} value={targetId} onChange={(event) => setTargetId(event.target.value)} autoFocus>
        <option value="">{t('screen.merge.placeholder')}</option>
        {targets.map((target) => (
          <option key={target.id} value={target.id}>
            {target.name}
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
        <p className="admin-field-error" role="alert">
          {t(`screen.validation.${problem}`)}
        </p>
      )}
    </form>
  );
}
