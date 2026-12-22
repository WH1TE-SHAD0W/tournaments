import { useTranslation } from 'react-i18next';
import { PlayerName } from '@/components/PlayerName';
import { playerNameText } from '@/lib/player-name';
import type { AdminPlayer } from './players-api';

/**
 * REG-008 item 3: players whose nickname does not look like a normal one, for the admin only. Built as the shared-name
 * warning (SharedNames): a closed summary with the count opens to the players, each with the reason and a button that
 * opens the existing edit form. The server computes the reason on every read and leaves withdrawn players out, so the
 * warning goes away by itself once the nickname changes. Nothing is changed or blocked here.
 */
export function OddNicknames({
  players,
  editDisabled,
  onEdit,
}: {
  players: readonly AdminPlayer[];
  editDisabled: boolean;
  onEdit: (player: AdminPlayer, opener: HTMLElement) => void;
}) {
  const { t } = useTranslation('players');
  const odd = players.filter((player) => player.oddNickname);
  if (odd.length === 0) return null;

  return (
    <details className="admin-review admin-shared-names admin-odd-nicknames">
      <summary>{t('oddNicknames.summary', { count: odd.length })}</summary>
      <section className="admin-review-group" aria-label={t('oddNicknames.region')}>
        <p className="admin-review-quiet">{t('oddNicknames.warning')}</p>
        <ul className="admin-review-list">
          {odd.map((player) => (
            <li key={player.id} className="admin-shared-player">
              <span>
                <PlayerName player={player} />{' '}
                {player.status !== 'active' && <span className="admin-status-pill">{t(`status.${player.status}`)}</span>}
              </span>
              <span className="admin-review-meta">
                <span>{t(`oddNicknames.reason.${player.oddNickname!}`)}</span>
              </span>
              <button
                type="button"
                className="admin-secondary-button"
                disabled={editDisabled}
                aria-label={t('oddNicknames.editLabel', { name: playerNameText(player) })}
                onClick={(event) => onEdit(player, event.currentTarget)}
              >
                {t('oddNicknames.edit')}
              </button>
            </li>
          ))}
        </ul>
      </section>
    </details>
  );
}
