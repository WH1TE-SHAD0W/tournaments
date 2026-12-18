import { CircleAlert, Layers, Lock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { EmptyState, PanelHeading } from '../admin/shared';
import type { BoardTable } from './board-api';
import { groupRows, groupText } from './group-model';
import { takesMatches } from './queue-model';
import type { GroupMover } from './useGroupMove';

/**
 * The groups panel of the board (TAB-007 items 2 to 4). Composed (ADR 0015) from the queue panel's parts: the
 * `admin-queue-panel` with its heading, `admin-queue-row` rows (the index is the group's place in its table's order)
 * and the table `select` of a queued match, here moving the whole group. A group that has started shows a lock and
 * its select is off (its single matches still move in the queue panel); a shared group is shown on each of its
 * tables. A refusal is shown above the list, translated by its code; the board is read again after every answer.
 */
export function GroupsPanel({ tables, mover }: { tables: readonly BoardTable[]; mover: GroupMover }) {
  const { t } = useTranslation('control-room');
  const rows = groupRows(tables);
  const busy = mover.pending;

  return (
    <section className="admin-panel admin-queue-panel admin-groups-panel">
      <PanelHeading
        eyebrow={t('groups.eyebrow')}
        title={t('groups.title')}
        action={<span className="admin-muted-count">{busy ? t('move.saving') : t('groups.action')}</span>}
      />
      {mover.failure && (
        <p className="admin-form-error admin-queue-error" role="alert">
          <CircleAlert aria-hidden="true" />
          {mover.failure}
        </p>
      )}
      {rows.length === 0 ? (
        <EmptyState icon={<Layers />} title={t('groups.empty.title')} detail={t('groups.empty.detail')} />
      ) : (
        <>
          <ol className="admin-queue-list" aria-label={t('groups.list')} aria-busy={busy}>
            {rows.map(({ table, group, index }) => {
              const name = groupText(t, group);
              const owner = group.tableId ?? table.id;
              return (
                <li key={`${table.id}-${group.id}`} className="admin-queue-row">
                  {group.started ? <Lock className="admin-queue-grip" aria-hidden="true" /> : <Layers className="admin-queue-grip" aria-hidden="true" />}
                  <span className="admin-queue-index">{String(index + 1).padStart(2, '0')}</span>
                  <div className="admin-queue-match">
                    <strong>{t('groups.row', { name, division: group.divisionName })}</strong>
                    <span>
                      {t('groups.detail', { label: table.label, left: t('groups.left', { count: group.matchesLeft }) })}
                      {group.started && t('groups.startedSuffix')}
                      {group.shared && t('groups.sharedSuffix')}
                    </span>
                  </div>
                  <div className="admin-queue-actions">
                    <label>
                      <span className="sr-only">{t('groups.tableLabel', { group: group.name })}</span>
                      <select
                        value={owner}
                        disabled={busy || group.started}
                        title={group.started ? t('groups.reason.started') : undefined}
                        onChange={(event) => mover.send({ groupId: group.id, fromTableId: group.tableId, toTableId: event.target.value })}
                      >
                        {tables.map((option) => (
                          <option key={option.id} value={option.id} disabled={option.id !== owner && !takesMatches(option)}>
                            {takesMatches(option) ? t('move.tableOption', { label: option.label }) : t('move.tableOptionOut', { label: option.label })}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                </li>
              );
            })}
          </ol>
          <div className="admin-info-strip">
            <Lock aria-hidden="true" />
            <span>{t('groups.hint')}</span>
          </div>
        </>
      )}
    </section>
  );
}
