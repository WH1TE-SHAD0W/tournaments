import { useTranslation } from 'react-i18next';
import { registeredText } from './duplicates-model';
import { sharedNameGroups, type SharedNameGroup } from './shared-names-model';
import type { AdminPlayer } from './players-api';
import { PlayerName } from '@/components/PlayerName';

/**
 * REG-004 AC3: players who share a name, for the admin only. A closed summary with the count opens to the groups; each
 * player shows what tells them apart (age, sex, division, registration time) and an edit button that opens the existing
 * edit form. Nothing is changed or blocked here. It stays apart from the possible duplicates (DuplicatePairs).
 */
export function SharedNames({
  players,
  divisionNames,
  editDisabled,
  onEdit,
}: {
  players: readonly AdminPlayer[];
  divisionNames: ReadonlyMap<string, string>;
  editDisabled: boolean;
  onEdit: (player: AdminPlayer, opener: HTMLElement) => void;
}) {
  const { t, i18n } = useTranslation('players');
  const groups = sharedNameGroups(players);
  if (groups.length === 0) return null;
  const language = i18n.language || 'sk';

  return (
    <details className="admin-review admin-shared-names">
      <summary>{t('shared.summary', { count: groups.length })}</summary>
      <div role="region" aria-label={t('shared.region')}>
        {groups.map((group) => (
          <SharedGroup key={group.key} group={group} divisionNames={divisionNames} language={language} editDisabled={editDisabled} onEdit={onEdit} />
        ))}
      </div>
    </details>
  );
}

function SharedGroup({
  group,
  divisionNames,
  language,
  editDisabled,
  onEdit,
}: {
  group: SharedNameGroup;
  divisionNames: ReadonlyMap<string, string>;
  language: string;
  editDisabled: boolean;
  onEdit: (player: AdminPlayer, opener: HTMLElement) => void;
}) {
  const { t } = useTranslation('players');
  return (
    <section className="admin-review-group" aria-label={t('shared.groupLabel', { name: group.name })}>
      <h3>{group.name}</h3>
      <p className="admin-review-quiet">{t('shared.warning')}</p>
      <ul className="admin-review-list">
        {group.players.map((player) => {
          const when = registeredText(player.createdAt, language);
          const division = player.divisionId === null ? t('shared.noDivision') : (divisionNames.get(player.divisionId) ?? t('shared.divisionUnknown'));
          return (
            <li key={player.id} className="admin-shared-player">
              <span>
                <span><PlayerName player={player} /></span>{' '}
                {player.status !== 'active' && <span className="admin-status-pill">{t(`status.${player.status}`)}</span>}
              </span>
              <span className="admin-review-meta">
                <span>{player.age === null ? t('review.ageUnknown') : t('review.age', { age: player.age })}</span>
                <span>{player.sex === null ? t('review.sexUnknown') : t('review.sex', { sex: t(`sex.${player.sex}`) })}</span>
                <span>{t('shared.division', { name: division })}</span>
                <span>{when ? t('review.registered', { when }) : t('shared.noTime')}</span>
              </span>
              <button
                type="button"
                className="admin-secondary-button"
                disabled={editDisabled}
                aria-label={t('shared.editLabel', { name: player.name })}
                onClick={(event) => onEdit(player, event.currentTarget)}
              >
                {t('shared.edit')}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
