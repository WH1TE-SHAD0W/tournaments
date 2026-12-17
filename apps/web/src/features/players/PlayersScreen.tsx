import './players.css';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Plus, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { translateErrorCode } from '@/lib/i18n';
import { RpcError, RpcNetworkError } from '@/lib/rpc';
import { adminRequest } from '../admin/admin-api';
import { EmptyState } from '../admin/shared';
import { PlayerForm, type PlayerFormMode, type SaveResult } from './PlayerForm';
import { PlayersTable, type DivisionLookup } from './PlayersTable';
import { BulkMoveBar, type MoveOutcome } from './BulkMoveBar';
import { divisionOptionsKey, fetchDivisionOptions, fetchPlayers, playersKey, playersListPrefix, type AdminPlayer, type PlayersFilter } from './players-api';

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

/** The open form and the element that opened it, which gets the focus back when the form closes. */
interface OpenForm {
  mode: PlayerFormMode;
  opener: HTMLElement | null;
}

/**
 * The admin players list (ADM-003 AC1 and AC2, REG-007 AC1 add and edit), in the prototype's `PlayersView` layout:
 * toolbar, the add-and-edit form when open, table, footer with the count. The search text and the filter stay in
 * component state: they never go into the address bar or the logs.
 */
export function PlayersScreen() {
  const { t } = useTranslation('players');
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [divisionId, setDivisionId] = useState('');
  const debouncedSearch = useDebounced(search.trim(), SEARCH_DELAY_MS);
  const [form, setForm] = useState<OpenForm | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const restoreFocusTo = useRef<HTMLElement | null>(null);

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

  // The unfiltered list is the whole tournament: a selected player a filter hides is still selected, and only a player
  // this list no longer has leaves the selection. It is the same cache entry as the list when no filter is set.
  const everyone = useQuery({
    queryKey: playersKey({}),
    queryFn: () => adminRequest(queryClient, () => fetchPlayers({})),
    retry: false,
  });
  // A player the list no longer has is left out of the selection here, while it is read; the stored ids are not used.
  const present = everyone.data ? new Set(everyone.data.map((player) => player.id)) : null;
  const selection: ReadonlySet<string> = present ? new Set([...selected].filter((id) => present.has(id))) : selected;

  const rows = players.data ?? [];
  const divisionOptions = divisions.data ?? [];

  function toggleOne(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /** Selects every shown player, or clears the shown ones when all of them are already selected. */
  function toggleShown(ids: readonly string[]) {
    setSelected((current) => {
      const allIn = ids.every((id) => current.has(id));
      const next = new Set(current);
      for (const id of ids) {
        if (allIn) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  }

  function moved(outcome: MoveOutcome) {
    void queryClient.invalidateQueries({ queryKey: playersListPrefix() });
    setSelected(new Set());
    const text = t('bulk.moved', { count: outcome.count, division: outcome.divisionName });
    setNotice(outcome.uneven ? `${text} ${t('bulk.unevenWarning')}` : text);
  }
  // Known names stay while a refresh fails: a loaded answer wins over the error state.
  const lookup: DivisionLookup = divisions.data
    ? { state: 'ready', names: new Map(divisionOptions.map((division) => [division.id, division.name])) }
    : divisions.isError
      ? { state: 'failed' }
      : { state: 'loading' };

  // Focus goes back to the opener once the form has closed (REG-007 AC1, keyboard users).
  useEffect(() => {
    if (form === null && restoreFocusTo.current) {
      restoreFocusTo.current.focus();
      restoreFocusTo.current = null;
    }
  }, [form]);

  function openAdd(opener: HTMLElement) {
    setNotice(null);
    setForm({ mode: { kind: 'add' }, opener });
  }

  function openEdit(player: AdminPlayer, opener: HTMLElement) {
    setNotice(null);
    setForm({ mode: { kind: 'edit', player }, opener });
  }

  function closeForm() {
    restoreFocusTo.current = form?.opener ?? null;
    setForm(null);
  }

  function saved(result: SaveResult) {
    // The list is refreshed after every save; a new player enters the pool without a division, and an edit never
    // moves a player, so the division options (names only) do not change.
    void queryClient.invalidateQueries({ queryKey: playersListPrefix() });
    if (result.kind === 'edited') {
      setNotice(t('notice.edited'));
    } else {
      // The server says where the player went: the pool, or the waitlist when the tournament is full.
      const text = result.status === 'waitlist' ? t('notice.waitlist') : t('notice.added');
      setNotice(result.isDuplicate ? `${text} ${t('notice.duplicate')}` : text);
    }
    closeForm();
  }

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
    body = (
      <PlayersTable
        players={rows}
        divisions={lookup}
        editDisabled={form !== null}
        onEdit={(player, opener) => openEdit(player, opener)}
        selectedIds={selection}
        onToggle={toggleOne}
        onToggleAll={toggleShown}
      />
    );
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
          <button type="button" className="admin-primary-button" onClick={(event) => openAdd(event.currentTarget)} disabled={form !== null}>
            <Plus aria-hidden="true" />
            {t('form.openAdd')}
          </button>
        </div>
        {notice && (
          <p className="admin-players-notice" role="status">
            {notice}
          </p>
        )}
        {selection.size > 0 && (
          <BulkMoveBar
            selectedIds={[...selection]}
            divisions={divisionOptions}
            onMoved={moved}
            onRefreshList={() => void queryClient.invalidateQueries({ queryKey: playersListPrefix() })}
          />
        )}
        {form && <PlayerForm key={form.mode.kind === 'edit' ? form.mode.player.id : 'add'} mode={form.mode} onClose={closeForm} onSaved={saved} />}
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
