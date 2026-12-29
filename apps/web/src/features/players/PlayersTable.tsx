import { useEffect, useRef, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Link2, Pencil, QrCode, Trash2, UserMinus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { hasAttendance, type AdminPlayer } from './players-api';
import { ArrivedToggle } from './ArrivedToggle';
import { ClubToggle } from './ClubToggle';
import type { PlayersSort, SortKey } from './players-sort';
import { DetectionFlag, VerificationValue } from './SstzCells';
import { PlayerName } from "@/components/PlayerName";
import { formatRegistered } from '@/lib/format';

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
  const name = lookup.names.get(divisionId);
  return name === undefined ? t('division.unknown') : <span className="admin-division-chip">{name}</span>;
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

/** ADM-003 item 7: a column header that sorts; `aria-sort` only on the sorted column. */
function SortHeader({ column, sort, onSort }: { column: SortKey; sort: PlayersSort; onSort: (key: SortKey) => void }) {
  const { t } = useTranslation('players');
  const sorted = sort.key === column;
  const Arrow = sort.dir === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th scope="col" aria-sort={sorted ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}>
      <button type="button" className="admin-sort" onClick={() => onSort(column)}>
        {t(`columns.${column}`)}
        {sorted && <Arrow aria-hidden="true" />}
      </button>
    </th>
  );
}

/**
 * One row of the admin players list. The row's action cell is where the later row actions (ADM-003 AC3: withdraw,
 * merge, move, import, export, delete; #271, #290, #347, #371, #373, #397) go.
 */
function PlayerRow({
  player,
  lookup,
  onEdit,
  editDisabled,
  onWithdraw,
  onDelete,
  onShowLink,
  onNewLink,
  selected,
  onToggle,
  selectionDisabled,
}: {
  player: AdminPlayer;
  lookup: DivisionLookup;
  onEdit: (player: AdminPlayer, opener: HTMLElement) => void;
  editDisabled: boolean;
  /** Opens the withdraw confirmation; not offered for a player who is already withdrawn (REG-007 AC1). */
  onWithdraw: (player: AdminPlayer, opener: HTMLElement) => void;
  /** Opens the delete confirmation (PRV-004 item 1); offered for every player whose version the list knows. */
  onDelete: (player: AdminPlayer, opener: HTMLElement) => void;
  /** Shows the player's current link (REG-007 item 13); offered as "Nový odkaz" is. */
  onShowLink: (player: AdminPlayer, opener: HTMLElement) => void;
  /** Opens the "Nový odkaz" confirmation (REG-007 item 9); offered in every status, not for a deleted player's row. */
  onNewLink: (player: AdminPlayer, opener: HTMLElement) => void;
  selected: boolean;
  onToggle: (id: string) => void;
  selectionDisabled: boolean;
}) {
  const { t } = useTranslation('players');
  // Only an active player is selectable: the server refuses a move of any other (DIV-003), so no box is offered.
  const withdrawn = player.status === 'withdrawn';
  return (
    <tr aria-selected={selected || undefined}>
      <td>
        {player.status !== 'active' ? null : <SelectBox label={t('bulk.selectPlayer', { name: player.name })} checked={selected} onChange={() => onToggle(player.id)} disabled={selectionDisabled} />}
      </td>
      {/* ADM-021: before the name, so on a phone the tick is on screen whatever the name's length. Active players only (item 3). */}
      <td>{hasAttendance(player) && <ArrivedToggle player={player} />}</td>
      <td>
        <span className={`admin-player-cell ${withdrawn ? 'admin-player-withdrawn' : ''}`}>
          <span className={`admin-avatar admin-avatar-${player.status}`} aria-hidden="true">
            {initialsOf(player.name)}
          </span>
          <strong><PlayerName player={player} /></strong>
          {/* ADM-019 item 1: the admin-only badge next to a marked player's name (ADM-018); never on a public page. */}
          {player.clubPlayer === true && <span className="admin-club-badge">{t('state.club')}</span>}
          <DetectionFlag player={player} />
        </span>
      </td>
      {/* DET-007 item 7: beside the flag, how far the check is for every player. */}
      <td><VerificationValue player={player} /></td>
      <td>{player.age === null ? <EmptyValue /> : player.age}</td>
      <td>{player.sex === null ? <EmptyValue /> : t(`sex.${player.sex}`)}</td>
      <td>
        <span className={`admin-status-pill admin-status-${player.status}`}>{t(`status.${player.status}`)}</span>
      </td>
      <td>{t(`source.${player.source}`)}</td>
      <td>
        <DivisionCell divisionId={player.divisionId} lookup={lookup} />
      </td>
      <td>{player.phase ?? 1}</td>
      {/* ADM-003 item 10: when the player registered or was added; admin-only, like the rest of the list. */}
      <td className="admin-registered">{player.createdAt === null ? <EmptyValue /> : formatRegistered(player.createdAt)}</td>
      <td className="admin-row-actions">
        <button type="button" className="admin-secondary-button" aria-label={t('row.editLabel', { name: player.name })} disabled={editDisabled} onClick={(event) => onEdit(player, event.currentTarget)}>
          <Pencil aria-hidden="true" />
          {t('row.edit')}
        </button>
        {player.deleted !== true && (
          <button
            type="button"
            className="admin-secondary-button"
            aria-label={t('link.show.rowLabel', { name: player.name })}
            disabled={editDisabled || selectionDisabled}
            onClick={(event) => onShowLink(player, event.currentTarget)}
          >
            <QrCode aria-hidden="true" />
            {t('link.show.row')}
          </button>
        )}
        {player.deleted !== true && (
          <button
            type="button"
            className="admin-secondary-button"
            aria-label={t('link.rowLabel', { name: player.name })}
            disabled={editDisabled || selectionDisabled}
            onClick={(event) => onNewLink(player, event.currentTarget)}
          >
            <Link2 aria-hidden="true" />
            {t('link.row')}
          </button>
        )}
        {player.deleted !== true && <ClubToggle player={player} disabled={editDisabled || selectionDisabled} />}
        {!withdrawn && (
          <button
            type="button"
            className="admin-secondary-button"
            aria-label={t('withdraw.rowLabel', { name: player.name })}
            disabled={editDisabled || selectionDisabled}
            onClick={(event) => onWithdraw(player, event.currentTarget)}
          >
            <UserMinus aria-hidden="true" />
            {t('withdraw.row')}
          </button>
        )}
        {typeof player.updatedAt === 'string' && (
          <button
            type="button"
            className="admin-secondary-button"
            aria-label={t('delete.rowLabel', { name: player.name })}
            disabled={editDisabled || selectionDisabled}
            onClick={(event) => onDelete(player, event.currentTarget)}
          >
            <Trash2 aria-hidden="true" />
            {t('delete.row')}
          </button>
        )}
      </td>
    </tr>
  );
}

export function PlayersTable({
  players,
  sort,
  onSort,
  divisions,
  onEdit,
  editDisabled,
  onWithdraw,
  onDelete,
  onShowLink,
  onNewLink,
  selectedIds,
  onToggle,
  onToggleAll,
  selectionDisabled,
}: {
  /** Already in the order of `sort`. */
  players: readonly AdminPlayer[];
  sort: PlayersSort;
  onSort: (key: SortKey) => void;
  divisions: DivisionLookup;
  onEdit: (player: AdminPlayer, opener: HTMLElement) => void;
  /** While a form is open the row buttons are off, so typed data cannot be lost by opening another player. */
  editDisabled: boolean;
  onWithdraw: (player: AdminPlayer, opener: HTMLElement) => void;
  onDelete: (player: AdminPlayer, opener: HTMLElement) => void;
  onShowLink: (player: AdminPlayer, opener: HTMLElement) => void;
  onNewLink: (player: AdminPlayer, opener: HTMLElement) => void;
  /** The selection (DIV-003 AC1), by player id; it can hold players a filter hides. */
  selectedIds: ReadonlySet<string>;
  onToggle: (id: string) => void;
  /** Selects every shown player, or clears the shown ones when all of them are selected. */
  onToggleAll: (ids: readonly string[]) => void;
  /** While a move is on its way the boxes are off: the selection cannot change under the request. */
  selectionDisabled: boolean;
}) {
  const { t } = useTranslation('players');
  // Only players who can be ticked count for the header box: the server moves active players only (DIV-003), so a
  // withdrawn, pending or waitlisted player has no box. Pending and waitlisted players are accepted first (REG-005).
  const selectable = players.filter((player) => player.status === 'active');
  const shownSelected = selectable.filter((player) => selectedIds.has(player.id)).length;
  const allShown = selectable.length > 0 && shownSelected === selectable.length;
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
                onChange={() => onToggleAll(selectable.map((player) => player.id))}
                disabled={selectionDisabled || selectable.length === 0}
              />
            </th>
            <SortHeader column="arrived" sort={sort} onSort={onSort} />
            <SortHeader column="name" sort={sort} onSort={onSort} />
            <SortHeader column="verification" sort={sort} onSort={onSort} />
            <SortHeader column="age" sort={sort} onSort={onSort} />
            <SortHeader column="sex" sort={sort} onSort={onSort} />
            <SortHeader column="status" sort={sort} onSort={onSort} />
            <SortHeader column="source" sort={sort} onSort={onSort} />
            <SortHeader column="division" sort={sort} onSort={onSort} />
            <SortHeader column="phase" sort={sort} onSort={onSort} />
            <SortHeader column="registered" sort={sort} onSort={onSort} />
            <th scope="col">
              <span className="sr-only">{t('columns.actions')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {players.map((player) => (
            <PlayerRow
              key={player.id}
              player={player}
              lookup={divisions}
              onEdit={onEdit}
              editDisabled={editDisabled}
              onWithdraw={onWithdraw}
              onDelete={onDelete}
              onShowLink={onShowLink}
              onNewLink={onNewLink}
              selected={selectedIds.has(player.id)}
              onToggle={onToggle}
              selectionDisabled={selectionDisabled}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}
