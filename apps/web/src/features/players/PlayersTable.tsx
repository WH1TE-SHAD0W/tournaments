import { useTranslation } from 'react-i18next';
import type { AdminPlayer } from './players-api';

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

/**
 * One row of the admin players list. Row actions of later issues (#270, #271, #290, #347, #371, #373) go in
 * a new cell at the end of this row and their column in `PlayersTable`; nothing is built for them here.
 */
function PlayerRow({ player, divisionName }: { player: AdminPlayer; divisionName: string | undefined }) {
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
      <td>{player.divisionId === null || divisionName === undefined ? <EmptyValue /> : divisionName}</td>
    </tr>
  );
}

export function PlayersTable({ players, divisionNames }: { players: readonly AdminPlayer[]; divisionNames: ReadonlyMap<string, string> }) {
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
          </tr>
        </thead>
        <tbody>
          {players.map((player) => (
            <PlayerRow key={player.id} player={player} divisionName={player.divisionId ? divisionNames.get(player.divisionId) : undefined} />
          ))}
        </tbody>
      </table>
    </div>
  );
}
