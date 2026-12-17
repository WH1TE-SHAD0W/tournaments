import { useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { GripVertical, Lock } from 'lucide-react';
import { readDraggedPlayerId, type BoardGroup } from './groups-model';

/** The player id carried by a drag: read from the drag data, null when missing or empty. */
function readDraggedPlayer(event: DragEvent<HTMLElement>): string | null {
  return readDraggedPlayerId(event.dataTransfer);
}

interface GroupCardProps {
  group: BoardGroup;
  divisionName: string;
  disabled: boolean;
  /** A player dropped on the card moves to this group (DIV-007 AC1, by drag). */
  onMoveDrop: (playerId: string, groupId: string) => void;
  /** A player dropped on another player swaps with that player (DIV-007 AC1, by drag). */
  onSwapDrop: (draggedPlayerId: string, targetPlayerId: string) => void;
}

/**
 * One group of the board, ported from the prototype's group card (`GroupsView`). Members are rows that can be dragged
 * when the group is open. The same moves are also offered by the tap controls above the board, so no step needs a drag.
 */
export function GroupCard({ group, divisionName, disabled, onMoveDrop, onSwapDrop }: GroupCardProps) {
  const { t } = useTranslation('groups');
  const [dropReady, setDropReady] = useState(false);
  const locked = group.locked;
  const canDrag = !locked && !disabled;

  const allowDrop = (event: DragEvent<HTMLElement>) => {
    if (!canDrag) return;
    event.preventDefault();
    setDropReady(true);
  };

  return (
    <section
      className={`admin-group-card ${dropReady ? 'admin-drop-ready' : ''}`}
      aria-labelledby={`group-${group.id}-title`}
      data-testid="group-card"
      data-group-id={group.id}
      onDragOver={allowDrop}
      onDragLeave={() => setDropReady(false)}
      onDrop={(event) => {
        setDropReady(false);
        if (!canDrag) return;
        event.preventDefault();
        const playerId = readDraggedPlayer(event);
        if (playerId) onMoveDrop(playerId, group.id);
      }}
    >
      <header>
        <div>
          <span>
            {divisionName} <i>{'·'}</i> {t('stage')}
          </span>
          <h2 id={`group-${group.id}-title`}>{group.name}</h2>
        </div>
        <span className="admin-group-count">{group.members.length}</span>
        {locked && (
          <span className="groups-locked-badge">
            <Lock aria-hidden="true" />
            {t('locked')}
          </span>
        )}
      </header>
      {locked && <p className="groups-locked-note">{t('lockedNotice')}</p>}
      {group.members.length === 0 ? (
        <p className="groups-empty-group">{t('emptyGroup')}</p>
      ) : (
        <ol className="groups-members">
          {group.members.map((member) => (
            <li
              key={member.playerId}
              className="admin-group-player"
              draggable={canDrag}
              data-testid="group-member"
              data-player-id={member.playerId}
              onDragStart={(event) => {
                event.dataTransfer.setData('text/plain', member.playerId);
                event.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(event) => {
                if (!canDrag) return;
                event.preventDefault();
              }}
              onDrop={(event) => {
                // The row handles the drop; the card must not also move the player.
                event.stopPropagation();
                setDropReady(false);
                if (!canDrag) return;
                event.preventDefault();
                const playerId = readDraggedPlayer(event);
                if (playerId && playerId !== member.playerId) onSwapDrop(playerId, member.playerId);
              }}
            >
              {canDrag && <GripVertical aria-hidden="true" />}
              <span className="groups-member-name">
                <strong>{member.name}</strong>
                {(member.pinned || member.preAssigned) && (
                  <small>
                    {[member.preAssigned && t('preAssigned'), member.pinned && t('pinned')].filter(Boolean).join(' · ')}
                  </small>
                )}
              </span>
              <span className="groups-member-position">{member.position}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
