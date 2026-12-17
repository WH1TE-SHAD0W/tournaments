import './players.css';

import { useEffect, useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { translateErrorCode } from '@/lib/i18n';
import { RpcError, RpcNetworkError } from '@/lib/rpc';
import { adminRequest } from '../admin/admin-api';
import { EmptyState } from '../admin/shared';
import { PlayersTable, type DivisionLookup } from './PlayersTable';
import { divisionOptionsKey, fetchDivisionOptions, fetchPlayers, playersKey, type PlayersFilter } from './players-api';

/** Pause after the last keystroke before the search is sent (ADM-003 AC2). */
const SEARCH_DELAY_MS = 300;

/** The value once it has stopped changing for `delay` milliseconds. */
function useDebounced<T>(value: T, delay: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

/**
 * The admin players list (ADM-003 AC1 and AC2), in the prototype's `PlayersView` layout: toolbar, table, footer
 * with the count. Every player with name, age, sex, status, source and division; a name search that ignores
 * diacritics (answered by the server) and a division filter. The search text and the filter stay in component
 * state: they never go into the address bar or the logs.
 */
export function PlayersScreen() {
  const { t } = useTranslation('players');
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [divisionId, setDivisionId] = useState('');
  const debouncedSearch = useDebounced(search.trim(), SEARCH_DELAY_MS);

  const filter: PlayersFilter = {
    ...(debouncedSearch ? { q: debouncedSearch } : {}),
    ...(divisionId ? { divisionId } : {}),
  };
  const isFiltered = Boolean(filter.q || filter.divisionId);

  const divisions = useQuery({
    queryKey: divisionOptionsKey(),
    queryFn: () => adminRequest(queryClient, fetchDivisionOptions),
    retry: false,
  });
  // Rows from the last answer stay on screen while a new search or filter is on its way.
  const players = useQuery({
    queryKey: playersKey(filter),
    queryFn: () => adminRequest(queryClient, () => fetchPlayers(filter)),
    retry: false,
    placeholderData: keepPreviousData,
  });

  const rows = players.data ?? [];
  const divisionOptions = divisions.data ?? [];
  const lookup: DivisionLookup = divisions.isError
    ? { state: 'failed' }
    : divisions.data
      ? { state: 'ready', names: new Map(divisionOptions.map((division) => [division.id, division.name])) }
      : { state: 'loading' };

  function errorText(error: unknown): string {
    if (error instanceof RpcNetworkError) return t('states.error.network');
    if (error instanceof RpcError) return translateErrorCode(error.code);
    return t('states.error.general');
  }

  let body: ReactNode;
  if (players.isError) {
    body = (
      <div className="admin-players-error" role="alert">
        <p>{errorText(players.error)}</p>
        <button type="button" className="admin-secondary-button" onClick={() => void players.refetch()}>
          {t('states.error.retry')}
        </button>
      </div>
    );
  } else if (players.isPending) {
    body = (
      <div className="admin-players-status" role="status">
        {t('states.loading')}
      </div>
    );
  } else if (rows.length === 0) {
    body = isFiltered ? (
      <EmptyState icon={<Search />} title={t('states.noMatch.title')} detail={t('states.noMatch.detail')} />
    ) : (
      <EmptyState title={t('states.empty.title')} detail={t('states.empty.detail')} />
    );
  } else {
    body = <PlayersTable players={rows} divisions={lookup} />;
  }

  return (
    <div className="admin-screen-content">
      <section className="admin-panel" aria-busy={players.isFetching}>
        <div className="admin-player-toolbar">
          <div className="admin-search">
            <Search aria-hidden="true" />
            <label className="sr-only" htmlFor="players-search">
              {t('search.label')}
            </label>
            <input
              id="players-search"
              type="search"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder={t('search.placeholder')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <label className="admin-select-wrap">
            <span className="sr-only">{t('filter.label')}</span>
            <select value={divisionId} onChange={(event) => setDivisionId(event.target.value)}>
              <option value="">{t('filter.all')}</option>
              {divisionOptions.map((division) => (
                <option key={division.id} value={division.id}>
                  {division.name}
                </option>
              ))}
            </select>
            <ChevronDown aria-hidden="true" />
          </label>
        </div>
        {divisions.isError && (
          <div className="admin-players-error" role="alert">
            <p>{t('states.divisions.error')}</p>
            <button type="button" className="admin-secondary-button" onClick={() => void divisions.refetch()}>
              {t('states.error.retry')}
            </button>
          </div>
        )}
        {body}
        {/* The count only once an answer is shown: never "0" while the list is loading or after a failed answer. */}
        {players.data !== undefined && !players.isError && (
          <div className="admin-table-footer">
            <span>{t('footer.shown', { count: rows.length })}</span>
          </div>
        )}
      </section>
    </div>
  );
}
