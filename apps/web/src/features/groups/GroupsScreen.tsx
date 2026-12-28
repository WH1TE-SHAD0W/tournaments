import './groups.css';
import '../admin/admin-dialog.css';

import { useCallback, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { PickToggle } from '@/components/PickToggle';
import { adminKey } from '../admin/admin-api';
import { EmptyState } from '../admin/shared';
import { usePublicLive } from '../dashboard/usePublicLive';
import { sortDivisionsByAge, type AdminDivision } from '../divisions/divisions-model';
import { fetchDivisions } from './api';
import { DivisionBoard } from './DivisionBoard';
import { divisionsShown, hasGroups, toggleDivision } from './division-toggles';
import { byPool } from './pool-names';

interface GroupsScreenProps {
  /** The divisions that are on, from the URL (`?divisions=`, DIV-013 Default); undefined: the screen's own choice. */
  selected?: readonly string[];
  /** Called with the new choice when a toggle is pressed; the route writes it to the URL. */
  onSelectedChange?: (ids: string[]) => void;
}

/**
 * The admin groups page ("Náhľad skupín", DIV-013): multi-select division toggles in the tables picker's style at the
 * top (item 1), and the groups of every division that is on stacked under its name (item 2). There is no division
 * dropdown, no reload or draw button, no small-division card and no pre-assign card (item 3): the groups come from the
 * start draw and change by drag and drop or the move and swap controls. A division in `group_stage` shows its
 * standings live (item 4, `GroupsLive`).
 */
export function GroupsScreen({ selected, onSelectedChange }: GroupsScreenProps = {}) {
  const { t } = useTranslation('groups');
  const queryClient = useQueryClient();
  const [ownChoice, setOwnChoice] = useState<readonly string[]>([]);
  const chosen = selected ?? ownChoice;

  const divisionsQuery = useQuery({ queryKey: adminKey('divisions'), queryFn: () => fetchDivisions(queryClient) });
  // Both pools, the normal ones first, each in the order of the divisions screen (DIV-001 item 9); an SSTZ category is
  // named with its pool everywhere on the page (DIV-013 item 5, DIV-015 item 8).
  const divisions: AdminDivision[] = useMemo(
    () => byPool(sortDivisionsByAge(divisionsQuery.data ?? []), (name) => t('sstzName', { name })),
    [divisionsQuery.data, t],
  );
  const shown = divisionsShown(divisions, chosen);
  const shownIds = shown.map((d) => d.id);

  const press = (id: string) => {
    const next = toggleDivision(divisions, shownIds, id);
    if (next === null) return;
    if (onSelectedChange) onSelectedChange(next);
    else setOwnChoice(next);
  };

  const anyLive = shown.some((d) => d.stage === 'group_stage');

  return (
    <div className="admin-screen-content groups-screen">
      <div className="admin-group-toolbar" id="groups-top" tabIndex={-1}>
        <div>
          <span className="admin-muted-count">{t('eyebrow')}</span>
          <p>{t('intro')}</p>
        </div>
      </div>

      {divisionsQuery.isPending && <p className="groups-status" role="status">{t('loading')}</p>}
      {divisionsQuery.isError && (
        <div className="groups-error">
          <EmptyState title={t('errorTitle')} detail={t('errorDetail')} />
          <button type="button" className="admin-secondary-button" onClick={() => void divisionsQuery.refetch()}>
            {t('retry')}
          </button>
        </div>
      )}
      {divisionsQuery.isSuccess && divisions.length === 0 && <EmptyState title={t('noDivisionTitle')} detail={t('noDivisionDetail')} />}

      {divisions.length > 0 && (
        <div className="groups-division-picker">
          <span className="groups-picker-label" id="groups-division-picker-label">
            {t('divisionsLabel')}
          </span>
          <ul className="admin-table-picker" aria-labelledby="groups-division-picker-label" aria-describedby="groups-division-picker-hint">
            {divisions.map((d) => {
              const off = !hasGroups(d);
              const on = shownIds.includes(d.id);
              // The last division that is on stays on (DIV-013 Default): the button says so instead of doing nothing.
              const lastOn = on && shownIds.length === 1;
              return (
                <li key={d.id} className="admin-table-pick-item">
                  <PickToggle
                    wide
                    pressed={on}
                    aria-disabled={off || lastOn || undefined}
                    title={off ? t('divisionNoGroups') : lastOn ? t('divisionLastOn') : undefined}
                    onClick={() => {
                      if (!off) press(d.id);
                    }}
                    data-testid="division-toggle"
                    data-division-id={d.id}
                  >
                    {d.name}
                  </PickToggle>
                </li>
              );
            })}
          </ul>
          <p className="groups-hint" id="groups-division-picker-hint">
            {t('divisionsHint')}
          </p>
        </div>
      )}

      {divisionsQuery.isSuccess && divisions.length > 0 && shown.length === 0 && (
        <EmptyState title={t('noGroupsTitle')} detail={t('noGroupsDetail')} />
      )}

      {anyLive && <GroupsLive />}

      {shown.map((division) => (
        <DivisionBoard
          key={division.id}
          division={division}
          // A player moves only within their pool (DIV-015 item 7), so the board offers the targets of its own.
          divisions={divisions.filter((other) => (other.pool ?? 'regular') === (division.pool ?? 'regular'))}
        />
      ))}
    </div>
  );
}

/**
 * DIV-013 item 4: keeps the standings of the divisions on screen live. It follows the tables' channels the way the
 * public tabs do (`usePublicLive`, LIV-004) and reads the standings again when a table changed more than its points
 * (a set or a match ended, another match came up); while the socket is down it reads them every 3 s (LIV-006).
 */
function GroupsLive() {
  const queryClient = useQueryClient();
  const reload = useCallback(() => {
    void queryClient.invalidateQueries({
      predicate: (query) => {
        const key = query.queryKey;
        return key.includes('groups') && key[key.length - 1] === 'schedule';
      },
    });
  }, [queryClient]);
  usePublicLive(reload);
  return null;
}
