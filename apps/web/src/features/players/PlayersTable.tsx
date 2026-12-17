import { useEffect, useRef, type ReactNode } from 'react';
import { Pencil } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { AdminPlayer } from './players-api';

/**
 * What the division lookup knows: still loading, failed, or the names by id. An id missing from a loaded lookup
 * is a different answer from "no division" (`divisionId === null`) and from a failed lookup.
 */
export type DivisionLookup = { state: 'loading' } | { state: 'failed' } | { state: 'ready'; names: ReadonlyMap<string, string> };

/** Shown in a cell whose value the player did not give; never `0` or the word "null" (ADM-003 AC1, since #725). */
function EmptyValue() {
  const { t } = useTranslation('players');
  return (
    <>
      <span aria-hidden="true">{t('emptyMark')}</span>
      <span className="sr-only">{t('empty')}</span>
    </>
  );
}

/** First letters of the first two words, for the decorative avatar (hidden from assistive technology). */
function initialsOf(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => Array.from(word)[0] ?? '')
    .join('')
    .toLocaleUpperCase('sk');
}

/** The division cell: "—" only for no division; the lookup's own state otherwise. */
function DivisionCell({ divisionId, lookup }: { divisionId: string | null; lookup: DivisionLookup }): ReactNode {
  const { t } = useTranslation('players');
  if (divisionId === null) return <EmptyValue />;
  if (lookup.state === 'loading') return t('division.loading');
  if (lookup.state === 'failed') return t('division.failed');
  return lookup.names.get(divisionId) ?? t('division.unknown');
}

/** The selection checkbox: its own 44 px box, so a finger hits the box and not just the 20 px square. */
function SelectBox({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: () => void; disabled: boolean }) {
  return (
    <span className="admin-check">
      <input type="checkbox" aria-label={label} checked={checked} onChange={onChange} disabled={disabled} />
    </span>
  );
}

/** The header box: checked when every shown row is selected, mixed when only some are. */
function SelectAllBox({ label, checked, mixed, onChange, disabled }: { label: string; checked: boolean; mixed: boolean; onChange: () => void; disabled: boolean }) {
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (box.current) box.current.indeterminate = mixed;
  }, [mixed]);
  return (
    <span className="admin-check">
      <input ref={box} type="checkbox" aria-label={label} checked={checked} onChange={onChange} disabled={disabled} />
    </span>
  );
}

/**
 * One row of the admin players list. The row's action cell is where the later row actions (ADM-003 AC3: withdraw,
 * merge, move, import, export, delete; #271, #290, #347, #371, #373) go; only edit is built here.
 */
function PlayerRow({
  player,
  lookup,
  onEdit,
  editDisabled,
  selected,
  onToggle,
  selectionDisabled,
}: {
  player: AdminPlayer;
  lookup: DivisionLookup;
  onEdit: (player: AdminPlayer, opener: HTMLElement) => void;
  editDisabled: boolean;
  selected: boolean;
  onToggle: (id: string) => void;
  selectionDisabled: boolean;
}) {
  const { t } = useTranslation('players');
  return (
    <tr aria-selected={selected || undefined}>
      <td>
        <SelectBox label={t('bulk.selectPlayer', { name: player.name })} checked={selected} onChange={() => onToggle(player.id)} disabled={selectionDisabled} />
      </td>
      <td>
        <span className="admin-player-cell">
          <span className="admin-avatar" aria-hidden="true">
            {initialsOf(player.name)}
          </span>
          <strong>{player.name}</strong>
        </span>
      </td>
      <td>{player.age === null ? <EmptyValue /> : player.age}</td>
      <td>{player.sex === null ? <EmptyValue /> : t(`sex.${player.sex}`)}</td>
      <td>
        <span className="admin-status-pill">{t(`status.${player.status}`)}</span>
      </td>
      <td>{t(`source.${player.source}`)}</td>
      <td>
        <DivisionCell divisionId={player.divisionId} lookup={lookup} />
      </td>
      <td className="admin-row-actions">
        <button type="button" className="admin-secondary-button" aria-label={t('row.editLabel', { name: player.name })} disabled={editDisabled} onClick={(event) => onEdit(player, event.currentTarget)}>
          <Pencil aria-hidden="true" />
          {t('row.edit')}
        </button>
      </td>
    </tr>
  );
}

export function PlayersTable({
  players,
  divisions,
  onEdit,
  editDisabled,
  selectedIds,
  onToggle,
  onToggleAll,
  selectionDisabled,
}: {
  players: readonly AdminPlayer[];
  divisions: DivisionLookup;
  onEdit: (player: AdminPlayer, opener: HTMLElement) => void;
  /** While a form is open the row buttons are off, so typed data cannot be lost by opening another player. */
  editDisabled: boolean;
  /** The selection (DIV-003 AC1), by player id; it can hold players a filter hides. */
  selectedIds: ReadonlySet<string>;
  onToggle: (id: string) => void;
  /** Selects every shown player, or clears the shown ones when all of them are selected. */
  onToggleAll: (ids: readonly string[]) => void;
  /** While a move is on its way the boxes are off: the selection cannot change under the request. */
  selectionDisabled: boolean;
}) {
  const { t } = useTranslation('players');
  const shownSelected = players.filter((player) => selectedIds.has(player.id)).length;
  const allShown = players.length > 0 && shownSelected === players.length;
  return (
    <div className="admin-table-scroll">
      <table className="admin-data-table">
        <caption className="sr-only">{t('table.caption')}</caption>
        <thead>
          <tr>
            <th scope="col">
              <SelectAllBox
                label={t('bulk.selectAllShown')}
                checked={allShown}
                mixed={shownSelected > 0 && !allShown}
                onChange={() => onToggleAll(players.map((player) => player.id))}
                disabled={selectionDisabled}
              />
            </th>
            <th scope="col">{t('columns.name')}</th>
            <th scope="col">{t('columns.age')}</th>
            <th scope="col">{t('columns.sex')}</th>
            <th scope="col">{t('columns.status')}</th>
            <th scope="col">{t('columns.source')}</th>
            <th scope="col">{t('columns.division')}</th>
            <th scope="col">
              <span className="sr-only">{t('columns.actions')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {players.map((player) => (
            <PlayerRow key={player.id} player={player} lookup={divisions} onEdit={onEdit} editDisabled={editDisabled} selected={selectedIds.has(player.id)} onToggle={onToggle} selectionDisabled={selectionDisabled} />
          ))}
        </tbody>
      </table>
    </div>
  );
}
