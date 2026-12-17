import type { ReactNode } from 'react';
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

/**
 * One row of the admin players list. The row's action cell is where the later row actions (ADM-003 AC3: withdraw,
 * merge, move, import, export, delete; #271, #290, #347, #371, #373) go; only edit is built here.
 */
function PlayerRow({
  player,
  lookup,
  onEdit,
  editDisabled,
}: {
  player: AdminPlayer;
  lookup: DivisionLookup;
  onEdit: (player: AdminPlayer, opener: HTMLElement) => void;
  editDisabled: boolean;
}) {
  const { t } = useTranslation('players');
  return (
    <tr>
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
}: {
  players: readonly AdminPlayer[];
  divisions: DivisionLookup;
  onEdit: (player: AdminPlayer, opener: HTMLElement) => void;
  /** While a form is open the row buttons are off, so typed data cannot be lost by opening another player. */
  editDisabled: boolean;
}) {
  const { t } = useTranslation('players');
  return (
    <div className="admin-table-scroll">
      <table className="admin-data-table">
        <caption className="sr-only">{t('table.caption')}</caption>
        <thead>
          <tr>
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
            <PlayerRow key={player.id} player={player} lookup={divisions} onEdit={onEdit} editDisabled={editDisabled} />
          ))}
        </tbody>
      </table>
    </div>
  );
}
