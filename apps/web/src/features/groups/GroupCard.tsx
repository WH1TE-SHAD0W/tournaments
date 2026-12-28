import { useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { GripVertical, Lock } from 'lucide-react';
import { readDraggedPlayerId, type BoardGroup } from './groups-model';
import type { StandingRow } from './schedule-model';
import { PlayerName } from '@/components/PlayerName';
import { SmallTables, type SmallTableData } from '@/components/SmallTables';

/** The player id carried by a drag: read from the drag data, null when missing or empty. */
function readDraggedPlayer(event: DragEvent<HTMLElement>): string | null {
  return readDraggedPlayerId(event.dataTransfer);
}

interface GroupCardProps {
  group: BoardGroup;
  divisionName: string;
  disabled: boolean;
  /** The player being dragged right now, if any (set by the screen on dragstart). */
  draggingPlayerId: string | null;
  canMovePlayerTo: (playerId: string, groupId: string) => boolean;
  canSwapPlayers: (playerId: string, otherPlayerId: string) => boolean;
  onDragStartPlayer: (playerId: string) => void;
  onDragEndPlayer: () => void;
  /** A player dropped on the card moves to this group (DIV-007 AC1, by drag). */
  onMoveDrop: (playerId: string, groupId: string) => void;
  /** A player dropped on another player swaps with that player (DIV-007 AC1, by drag). */
  onSwapDrop: (draggedPlayerId: string, targetPlayerId: string) => void;
  /**
   * The group's standings once the division plays its group matches (DIV-013 item 4), in the server's order; the card
   * then shows the table instead of the member list. Undefined before that.
   */
  standings?: readonly StandingRow[];
  /** The small tables that decided a tie in the group (DSH-004 item 6), shown under its standings. */
  smallTables?: readonly SmallTableData[];
}

/**
 * One group of the board, ported from the prototype's group card (`GroupsView`). Members are rows that can be dragged
 * when the group is open. Only a drop that really changes something is highlighted and accepted: a card highlights
 * for a move, a player row for a swap. Nothing highlights over the dragged player's own card or a locked card.
 * The tap controls above the board offer the same changes, so no step needs a drag. There are no pin buttons: the
 * groups come from the start draw and change only by moves and swaps (DIV-006 item 4, #1321).
 */
export function GroupCard({
  group,
  divisionName,
  disabled,
  draggingPlayerId,
  canMovePlayerTo,
  canSwapPlayers,
  onDragStartPlayer,
  onDragEndPlayer,
  onMoveDrop,
  onSwapDrop,
  standings,
  smallTables,
}: GroupCardProps) {
  const { t } = useTranslation('groups');
  const [cardOver, setCardOver] = useState(false);
  const [swapOver, setSwapOver] = useState<string | null>(null);
  const canDrag = !group.locked && !disabled;
  const moveHere = draggingPlayerId !== null && canMovePlayerTo(draggingPlayerId, group.id);

  // No highlight survives a change of drag (in particular the end of one), whichever element the pointer was over.
  // Adjusting the state while rendering, as React recommends for a prop change, avoids a stale highlight.
  const [seenDragging, setSeenDragging] = useState(draggingPlayerId);
  if (seenDragging !== draggingPlayerId) {
    setSeenDragging(draggingPlayerId);
    setCardOver(false);
    setSwapOver(null);
  }

  return (
    <section
      className={`admin-group-card ${cardOver && moveHere ? 'admin-drop-ready' : ''}`}
      aria-labelledby={`group-${group.id}-title`}
      data-testid="group-card"
      data-group-id={group.id}
      onDragOver={(event) => {
        if (!moveHere) return;
        event.preventDefault();
        setCardOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setCardOver(false);
      }}
      onDrop={(event) => {
        setCardOver(false);
        const playerId = readDraggedPlayer(event);
        if (!playerId || !canMovePlayerTo(playerId, group.id)) return;
        event.preventDefault();
        onMoveDrop(playerId, group.id);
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
        {group.locked && (
          <span className="groups-locked-badge">
            <Lock aria-hidden="true" />
            {t('locked')}
          </span>
        )}
      </header>
      {group.locked && !standings && <p className="groups-locked-note">{t('lockedNotice')}</p>}
      {standings ? (
        <>
          <StandingsTable caption={t('standings.caption', { name: group.name })} rows={standings} />
          <SmallTables
            standings={standings}
            tables={smallTables}
            renderTable={(rows) => <StandingsTable caption={t('smallTable.caption', { name: group.name })} rows={rows} small />}
          />
        </>
      ) : group.members.length === 0 ? (
        <p className="groups-empty-group">{t('emptyGroup')}</p>
      ) : (
        <ol className="groups-members">
          {group.members.map((member) => {
            const swapHere = draggingPlayerId !== null && canSwapPlayers(draggingPlayerId, member.playerId);
            const labels = [member.preAssigned && t('preAssigned'), member.pinned && t('pinned')].filter(Boolean);
            return (
              <li
                key={member.playerId}
                className={`admin-group-player ${swapOver === member.playerId && swapHere ? 'groups-swap-target' : ''}`}
                draggable={canDrag}
                data-testid="group-member"
                data-player-id={member.playerId}
                onDragStart={(event) => {
                  event.dataTransfer.setData('text/plain', member.playerId);
                  event.dataTransfer.effectAllowed = 'move';
                  onDragStartPlayer(member.playerId);
                }}
                onDragEnd={() => {
                  setSwapOver(null);
                  setCardOver(false);
                  onDragEndPlayer();
                }}
                onDragOver={(event) => {
                  // A row is never a move target for its card: stop here so the card does not highlight,
                  // and drop any card highlight left from the card the pointer came from.
                  event.stopPropagation();
                  setCardOver(false);
                  if (!swapHere) return;
                  event.preventDefault();
                  setSwapOver(member.playerId);
                }}
                onDragLeave={() => setSwapOver((current) => (current === member.playerId ? null : current))}
                onDrop={(event) => {
                  // The row handles the drop; the card must not also move the player.
                  event.stopPropagation();
                  setSwapOver(null);
                  setCardOver(false);
                  const playerId = readDraggedPlayer(event);
                  if (!playerId || !canSwapPlayers(playerId, member.playerId)) return;
                  event.preventDefault();
                  onSwapDrop(playerId, member.playerId);
                }}
              >
                {canDrag && <GripVertical aria-hidden="true" />}
                <span className="admin-seed-pill" aria-hidden="true">
                  {String(member.position).padStart(2, '0')}
                </span>
                <span className="groups-member-name">
                  <strong><PlayerName player={member} /></strong>
                  {labels.length > 0 && <small>{labels.join(' · ')}</small>}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/**
 * A group's live standings (DIV-013 item 4): position, matches played, won and lost (DSH-004 item 5), sets and points in the sets, in the order and
 * with the positions the server ranks (RUL-007, RUL-008). Composed from the admin board's table parts (ADR 0015): the
 * seed pill for the position and the theme's muted text for the head. The small tables under it
 * (DSH-004 item 6) are drawn by the same component.
 */
function StandingsTable({ caption, rows, small = false }: { caption: string; rows: readonly StandingRow[]; small?: boolean }) {
  const { t } = useTranslation('groups');
  if (rows.length === 0) return <p className="groups-empty-group">{t('emptyGroup')}</p>;
  return (
    <table className="groups-standings" aria-label={caption} data-testid={small ? 'small-table' : 'group-standings'}>
      <thead>
        <tr>
          <th scope="col">{t('standings.position')}</th>
          <th scope="col">{t('standings.player')}</th>
          {(['played', 'won', 'lost'] as const).map((column) => (
            <th key={column} scope="col" title={t(`standings.${column}Title`)} aria-label={t(`standings.${column}Title`)}>
              {t(`standings.${column}`)}
            </th>
          ))}
          <th scope="col">{t('standings.sets')}</th>
          <th scope="col">{t('standings.points')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.playerId} data-testid={small ? 'small-table-row' : 'standing-row'} data-player-id={row.playerId}>
            <td>
              <span className="admin-seed-pill">{row.position}</span>
            </td>
            <th scope="row" className="groups-standings-name"><PlayerName player={row} /></th>
            <td>{row.played}</td>
            <td>{row.won}</td>
            <td>{row.lost}</td>
            <td>{t('standings.setsValue', { won: row.setsFor, lost: row.setsAgainst })}</td>
            <td>
              <strong>{t('standings.pointsValue', { won: row.pointsFor, lost: row.pointsAgainst })}</strong>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
