import { useEffect, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ChevronDown, CircleAlert, List, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { sortSlovak } from '@/lib/sort';
import { MatchRow } from './MatchRow';
import {
  dashboardKeys,
  fetchDivisions,
  fetchMatches,
  MATCHES_PAGE_SIZE,
  type MatchFilter,
} from './public-api';
import { usePublicLive } from './usePublicLive';

/** The search asks the server once typing pauses this long. */
export const SEARCH_DEBOUNCE_MS = 300;

const FILTERS: Array<MatchFilter | null> = [null, 'playing', 'upcoming', 'finished'];

/**
 * The Matches tab (DSH-003), ported from the prototype's `MatchesView` and `MatchRow`: every match, filtered by now
 * playing, upcoming or finished and by division, with a search by player name that ignores diacritics and case (the
 * server's `unaccent` search, I18N-006). Kept live (DSH-001 item 2): the points of a match in play move with the
 * score feed; any other change reads the list again. Filter chips and the division select are the prototype's
 * `filter-row` and `division-select`; the search field is composed from the same parts.
 */
export function MatchesTab() {
  const { t } = useTranslation('dashboard');
  const [filter, setFilter] = useState<MatchFilter | null>(null);
  const [divisionId, setDivisionId] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');

  useEffect(() => {
    const id = setTimeout(() => setQ(typed.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [typed]);

  const divisions = useQuery({ queryKey: dashboardKeys.divisions, queryFn: fetchDivisions, staleTime: 60_000 });
  const params = { filter, divisionId, q };
  const list = useInfiniteQuery({
    queryKey: dashboardKeys.matches(params),
    queryFn: ({ pageParam, signal }) => fetchMatches(params, pageParam, signal),
    initialPageParam: 0,
    getNextPageParam: (last) => {
      const next = last.offset + last.matches.length;
      return next < last.total && last.matches.length > 0 ? next : undefined;
    },
    placeholderData: (previous) => previous,
  });
  const { refetch } = list;
  const live = usePublicLive(() => void refetch({ cancelRefetch: false }));

  const matches = list.data?.pages.flatMap((page) => page.matches) ?? [];
  const total = list.data?.pages[0]?.total ?? 0;
  const filtered = filter !== null || divisionId !== null || q !== '';

  const body = (() => {
    if (list.isPending) {
      return <p className="tab-state" role="status">{t('matches.loading')}</p>;
    }
    if (list.isError && (!list.data || list.isPlaceholderData)) {
      return (
        <div className="tab-state tab-error" role="alert">
          <CircleAlert aria-hidden="true" />
          <strong>{t('matches.error')}</strong>
          <button type="button" className="outline-action" onClick={() => void list.refetch()}>
            {t('matches.retry')}
          </button>
        </div>
      );
    }
    if (matches.length === 0) {
      return (
        <div className="tab-state" role="status">
          <span className="coming-soon-icon" aria-hidden="true"><List /></span>
          <strong>{t('matches.empty')}</strong>
          <span>{filtered ? t('matches.emptyFiltered') : t('matches.emptyAll')}</span>
        </div>
      );
    }
    return (
      <>
        <div className="list-summary">
          <span>{t('matches.count', { count: total })}</span>
        </div>
        {matches.map((match) => (
          <MatchRow
            key={match.id}
            match={match}
            context={[match.divisionName, match.groupName].filter(Boolean).join(` ${t('match.separator')} `)}
            live={live.get(match.id)}
            showTable
          />
        ))}
        {list.hasNextPage && (
          <div className="list-more">
            {list.isFetchNextPageError && <span role="alert">{t('matches.moreError')}</span>}
            <button
              type="button"
              className="outline-action"
              disabled={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
            >
              {t('matches.more')}
            </button>
          </div>
        )}
      </>
    );
  })();

  return (
    <section className="matches-tab" aria-label={t('tabs.matches')} data-page-size={MATCHES_PAGE_SIZE}>
      <div className="filter-row" role="group" aria-label={t('matches.filters')}>
        <span>{t('matches.show')}</span>
        {FILTERS.map((item) => (
          <button
            key={item ?? 'all'}
            type="button"
            className={filter === item ? 'filter-chip selected' : 'filter-chip'}
            aria-pressed={filter === item}
            onClick={() => setFilter(item)}
          >
            {t(`matches.filter.${item ?? 'all'}`)}
          </button>
        ))}
      </div>
      <div className="match-tools">
        <div className="division-select">
          <label className="sr-only" htmlFor="matches-division">{t('matches.division')}</label>
          <select
            id="matches-division"
            value={divisionId ?? ''}
            onChange={(event) => setDivisionId(event.target.value || null)}
          >
            <option value="">{t('matches.allDivisions')}</option>
            {sortSlovak(divisions.data ?? [], (d) => d.name).map((d) => (
              <option key={d.id} value={d.id}>{d.name}</option>
            ))}
          </select>
          <ChevronDown aria-hidden="true" />
        </div>
        <label className="match-search">
          <Search aria-hidden="true" />
          <span className="sr-only">{t('matches.search')}</span>
          <input
            type="search"
            value={typed}
            maxLength={50}
            placeholder={t('matches.searchPlaceholder')}
            onChange={(event) => setTyped(event.target.value)}
          />
        </label>
      </div>
      <div className="matches-view" aria-busy={list.isFetching}>{body}</div>
    </section>
  );
}
