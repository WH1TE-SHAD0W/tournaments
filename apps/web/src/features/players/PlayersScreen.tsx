import { playerNameText } from '@/lib/player-name';
import './players.css';
import './players-roster.css';
import '../admin/admin-dialog.css';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Plus, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { translateErrorCode } from '@/lib/i18n';
import { RpcError, RpcNetworkError } from '@/lib/rpc';
import { adminKey, adminRequest } from '../admin/admin-api';
import { divisionsKey, fetchDivisions } from '../divisions/divisions-api';
import { EmptyState } from '../admin/shared';
import { PlayerForm, type PlayerFormMode, type SaveResult } from './PlayerForm';
import { PlayersTable, type DivisionLookup } from './PlayersTable';
import { BulkMoveBar, type MoveOutcome } from './BulkMoveBar';
import { WithdrawDialog, type WithdrawOutcome } from './WithdrawDialog';
import { DeleteDialog, type DeleteOutcome } from './DeleteDialog';
import { CurrentLinkDialog, NewLinkDialog, PersonalLinkDialog, type ShownLink } from './PersonalLinkDialogs';
import { PendingReview } from './PendingReview';
import { DuplicatePairs } from './DuplicatePairs';
import { OddNicknames } from './OddNicknames';
import { SharedNames } from './SharedNames';
import { ImportDialog } from './ImportDialog';
import { duplicatesKey } from './duplicates-api';
import { waitingOldestFirst } from './waiting';
import { unplacedPlayers, type PlacementFilter } from './placement-filter';
import { DEFAULT_SORT, nextSort, sortPlayers, type PlayersSort } from './players-sort';
import { divisionOptionsKey, fetchDivisionOptions, fetchPlayers, hasAttendance, MEMBER_STATES, VERIFICATIONS, type Verification, playersKey, playersListPrefix, type AdminPlayer, type MemberState, type PlayerStatus, type PlayersFilter } from './players-api';

/** Pause after the last keystroke before the search is sent (ADM-003 AC2). */
const SEARCH_DELAY_MS = 300;

const STATUSES: readonly PlayerStatus[] = ['active', 'pending', 'waitlist', 'withdrawn'];

/** DET-007 item 7: the list is read again often while a check waits, so the column follows the queue without a reload. */
const listInterval = (list: readonly AdminPlayer[] | undefined) => (list?.some((player) => player.detection?.verification === 'waiting') ? 5_000 : 30_000);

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
  /** ADM-022 item 6: the filter by state (Off, Klub, SSTZ), empty for every player. */
  const [stateFilter, setStateFilter] = useState<'' | MemberState>('');
  /** ADM-003 item 6: the attendance filter, empty for every player (ADM-021). */
  const [arrivedFilter, setArrivedFilter] = useState<'' | 'present' | 'missing'>('');
  /** ADM-003 item 6: the status filter, empty for every status. */
  const [statusFilter, setStatusFilter] = useState<'' | PlayerStatus>('');
  /** ADM-003 item 8: who is in no category or group yet; worked out here from the whole list, not sent to the server. */
  const [placementFilter, setPlacementFilter] = useState<PlacementFilter>('');
  /** DET-007 item 4: one value of the column "Overenie SSTZ", worked out here from the rows, not sent to the server. */
  const [verificationFilter, setVerificationFilter] = useState<'' | Verification>('');
  /** ADM-003 item 7: kept here, not in the table, so it survives an empty answer; leaving the screen drops it. */
  const [sort, setSort] = useState<PlayersSort>(DEFAULT_SORT);
  const debouncedSearch = useDebounced(search.trim(), SEARCH_DELAY_MS);
  const [form, setForm] = useState<OpenForm | null>(null);
  /** The import dialog and the button that opened it (REG-007 AC2, #373); the focus goes back to that button. */
  const [importing, setImporting] = useState<{ opener: HTMLElement | null } | null>(null);
  const importOpener = useRef<HTMLElement | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [moving, setMoving] = useState(false);
  /** The withdraw confirmation and the row button that opened it (REG-007 AC1). */
  const [withdrawing, setWithdrawing] = useState<{ player: AdminPlayer; opener: HTMLElement | null } | null>(null);
  /** The delete confirmation and the row button that opened it (PRV-004 item 1). */
  const [deleting, setDeleting] = useState<{ player: AdminPlayer; opener: HTMLElement | null } | null>(null);
  /** The "Nový odkaz" confirmation, and the link being shown after it or after an add (REG-007 items 8 and 9). */
  const [renewing, setRenewing] = useState<{ player: AdminPlayer; opener: HTMLElement | null } | null>(null);
  /** "Odkaz a QR": whose current link is open (REG-007 item 13). */
  const [showing, setShowing] = useState<{ player: AdminPlayer; opener: HTMLElement | null } | null>(null);
  const [shownLink, setShownLink] = useState<{ link: ShownLink; opener: HTMLElement | null } | null>(null);
  /** A row dialog is open: the other actions that open a dialog are off. */
  const rowDialogOpen = withdrawing !== null || deleting !== null || renewing !== null || showing !== null || shownLink !== null;
  const restoreFocusTo = useRef<HTMLElement | null>(null);
  /** Changes on every new action: the review clears its accepted notice then (REG-005 AC2). */
  const [actionToken, setActionToken] = useState(0);

  /** Another action on the screen: the notice and the review's accepted notice go. */
  function clearNotices() {
    setNotice(null);
    setActionToken((n) => n + 1);
  }
  /** Set by a successful move: the notice takes the focus when it is shown (DIV-003 AC2, keyboard and screen reader). */
  const focusNoticeNext = useRef(false);

  const filter: PlayersFilter = {
    ...(debouncedSearch ? { q: debouncedSearch } : {}),
    ...(divisionId ? { divisionId } : {}),
    ...(stateFilter ? { state: stateFilter } : {}),
    ...(arrivedFilter ? { arrived: arrivedFilter === 'present' } : {}),
    ...(statusFilter ? { status: statusFilter } : {}),
  };
  const isFiltered = Boolean(filter.q || filter.divisionId || filter.state || filter.arrived !== undefined || filter.status || placementFilter || verificationFilter);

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
    refetchInterval: (query) => listInterval(query.state.data as AdminPlayer[] | undefined),
  });

  // The unfiltered list is the whole tournament: a selected player a filter hides is still selected, and only a player
  // this list no longer has leaves the selection. It is the same cache entry as the list when no filter is set.
  // Read again every 30 s while the tab is open, so a new registration shows up without a reload (REG-005 AC2).
  const everyone = useQuery({
    queryKey: playersKey({}),
    queryFn: () => adminRequest(queryClient, () => fetchPlayers({})),
    retry: false,
    refetchInterval: (query) => listInterval(query.state.data as AdminPlayer[] | undefined),
  });
  // ADM-003 item 8: the categories with their ranges and stages, read again like the list, since a start changes both.
  const categories = useQuery({
    queryKey: divisionsKey,
    queryFn: () => adminRequest(queryClient, fetchDivisions),
    retry: false,
    refetchInterval: 30_000,
  });
  const unplaced = everyone.data && categories.data ? unplacedPlayers(categories.data, everyone.data) : null;
  // The review of the waiting players reads the whole list, not the search or the division filter.
  const waiting = waitingOldestFirst(everyone.data ?? []);
  const activeCount = (everyone.data ?? []).filter((player) => player.status === 'active').length;
  // ADM-021 item 5: the present ones among all active players, whatever the search and the filters show.
  const expected = (everyone.data ?? []).filter(hasAttendance);
  const presentCount = expected.filter((player) => player.arrivedAt).length;
  // ADM-019 item 1, ADM-022 item 6: how many players are in each state, over the whole tournament, not the filtered rows.
  const stateCount = (state: MemberState) => (everyone.data ?? []).filter((player) => player.memberState === state).length;
  // The withdraw dialog reads the player as the list says now: a player accepted meanwhile gets the normal text.
  const withdrawingNow = withdrawing ? (everyone.data?.find((player) => player.id === withdrawing.player.id) ?? withdrawing.player) : null;
  // The delete dialog sends the version the list has now: after a stale-version refusal the refreshed record is used.
  const deletingNow = deleting ? (everyone.data?.find((player) => player.id === deleting.player.id) ?? deleting.player) : null;
  const placed = placementFilter === '' ? (players.data ?? []) : (players.data ?? []).filter((player) => unplaced?.[placementFilter].has(player.id));
  const rows = verificationFilter === '' ? placed : placed.filter((player) => player.detection?.verification === verificationFilter);
  // DET-007 item 4: the red flags over the whole tournament.
  const redFlags = (everyone.data ?? []).filter((player) => player.detection?.flag).length;
  const orangeFlags = (everyone.data ?? []).filter((player) => player.detection?.verification === 'verified').length;
  const rowIds = new Set(rows.map((player) => player.id));
  const divisionOptions = divisions.data ?? [];
  // A selected player stays while the unfiltered list or the rows on screen still have him. A player who registered
  // after the list was read is found by a search, so the rows count as known too (DIV-003 AC1).
  const knownIds = everyone.data ? new Set([...everyone.data.map((player) => player.id), ...rowIds]) : null;
  // A withdrawn player leaves the selection (the server refuses his move, DIV-003), whether this screen withdrew him or another admin did.
  const withdrawnIds = new Set([...(everyone.data ?? []), ...rows].filter((player) => player.status === 'withdrawn').map((player) => player.id));
  const selection: ReadonlySet<string> = knownIds
    ? new Set([...selected].filter((id) => knownIds.has(id) && !withdrawnIds.has(id)))
    : new Set([...selected].filter((id) => !withdrawnIds.has(id)));
  // Selected players the current filter hides: they are still counted (DIV-003 AC1).
  const hiddenCount = isFiltered && players.data ? [...selection].filter((id) => !rowIds.has(id)).length : 0;

  /** A ticked player the unfiltered list does not know yet: that list is read again, so the next answer has him. */
  function refreshIfUnknown(ids: readonly string[]) {
    const known = new Set((everyone.data ?? []).map((player) => player.id));
    if (ids.some((id) => !known.has(id))) void queryClient.invalidateQueries({ queryKey: playersKey({}) });
  }

  function toggleOne(id: string) {
    refreshIfUnknown([id]);
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /** Selects every shown player, or clears the shown ones when all of them are already selected. */
  function toggleShown(ids: readonly string[]) {
    refreshIfUnknown(ids);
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

  /** After a move, or a lost answer, everything that shows players or groups is read again: the server's data. */
  function refreshAfterChange() {
    void queryClient.invalidateQueries({ queryKey: playersListPrefix() });
    void queryClient.invalidateQueries({ queryKey: divisionsKey });
    void queryClient.invalidateQueries({ queryKey: adminKey('groups') });
    void queryClient.invalidateQueries({ queryKey: adminKey('players', 'target-groups') });
    void queryClient.invalidateQueries({ queryKey: duplicatesKey() });
  }

  function moved(outcome: MoveOutcome) {
    refreshAfterChange();
    setSelected(new Set());
    const parts = [t('bulk.moved', { count: outcome.count, division: outcome.divisionName })];
    if (outcome.uneven) parts.push(t('bulk.unevenWarning'));
    focusNoticeNext.current = true;
    setNotice(parts.join(' '));
  }
  // Known names stay while a refresh fails: a loaded answer wins over the error state.
  const lookup: DivisionLookup = divisions.data
    ? { state: 'ready', names: new Map(divisionOptions.map((division) => [division.id, division.name])) }
    : divisions.isError
      ? { state: 'failed' }
      : { state: 'loading' };

  const divisionName = (player: AdminPlayer) => {
    if (player.divisionId === null) return null;
    if (lookup.state !== 'ready') return t(`division.${lookup.state}`);
    return lookup.names.get(player.divisionId) ?? t('division.unknown');
  };
  // Until a header is tapped the rows stay as the server sends them: by name in its Slovak collation (item 1).
  const sortedRows = sort === DEFAULT_SORT ? rows : sortPlayers(rows, sort, {
    sex: (player) => (player.sex === null ? null : t(`sex.${player.sex}`)),
    status: (player) => t(`status.${player.status}`),
    source: (player) => t(`source.${player.source}`),
    division: divisionName,
  });

  // The import dialog's opener gets the focus back once the dialog has closed and its button is enabled again.
  useEffect(() => {
    if (importing === null && importOpener.current) {
      importOpener.current.focus();
      importOpener.current = null;
    }
  }, [importing]);

  // Focus goes back to the opener once the form has closed (REG-007 AC1, keyboard users).
  useEffect(() => {
    if (form === null && restoreFocusTo.current) {
      restoreFocusTo.current.focus();
      restoreFocusTo.current = null;
    }
  }, [form]);

  // A closed row dialog gives the focus back to its button when that still exists, else to the search box.
  useEffect(() => {
    if (rowDialogOpen || restoreFocusTo.current === null) return;
    const target = restoreFocusTo.current;
    restoreFocusTo.current = null;
    (target.isConnected ? target : document.getElementById('players-search'))?.focus();
  }, [rowDialogOpen]);

  function openWithdraw(player: AdminPlayer, opener: HTMLElement) {
    clearNotices();
    setWithdrawing({ player, opener });
  }

  function cancelWithdraw() {
    restoreFocusTo.current = withdrawing?.opener ?? null;
    setWithdrawing(null);
  }

  /** The server answered the withdrawal (or said he was already withdrawn): the lists are read again, the tick goes. */
  function withdrawDone(outcome: WithdrawOutcome) {
    refreshAfterChange();
    setWithdrawing(null);
    restoreFocusTo.current = null;
    if (outcome.kind === 'withdrawn') {
      setSelected((current) => {
        const next = new Set(current);
        next.delete(outcome.player.id);
        return next;
      });
      // The counts are said only where they are not 0 (DIV-009 AC2): the walkovers, and a match the referee still finishes.
      const parts = [t('withdraw.done', { name: playerNameText(outcome.player) })];
      if (outcome.counts.walkovers > 0) parts.push(t('withdraw.walkovers', { count: outcome.counts.walkovers }));
      if (outcome.counts.matchesInPlay > 0) parts.push(t('withdraw.inPlay', { count: outcome.counts.matchesInPlay }));
      setNotice(parts.join(' '));
    } else {
      setNotice(t('withdraw.gone'));
    }
    // The notice takes the focus: the row the withdrawal came from may be gone now.
    focusNoticeNext.current = true;
  }

  function openDelete(player: AdminPlayer, opener: HTMLElement) {
    clearNotices();
    setDeleting({ player, opener });
  }

  function cancelDelete() {
    restoreFocusTo.current = deleting?.opener ?? null;
    setDeleting(null);
  }

  /** The server deleted the player's data (or says he is gone): the lists are read again and he leaves the selection. */
  function deleteDone(outcome: DeleteOutcome) {
    refreshAfterChange();
    setDeleting(null);
    restoreFocusTo.current = null;
    setSelected((current) => {
      if (!current.has(outcome.playerId)) return current;
      const next = new Set(current);
      next.delete(outcome.playerId);
      return next;
    });
    setNotice(outcome.kind === 'deleted' ? t(`delete.done.${outcome.mode}`) : t('delete.gone'));
    // The notice takes the focus: the row the delete came from may be gone now.
    focusNoticeNext.current = true;
  }

  function openNewLink(player: AdminPlayer, opener: HTMLElement) {
    clearNotices();
    setRenewing({ player, opener });
  }

  function cancelNewLink() {
    restoreFocusTo.current = renewing?.opener ?? null;
    setRenewing(null);
  }

  /** The new link takes the confirmation's place; a player who is gone leaves a notice (REG-007 items 9 and 10). */
  function newLinkDone(link: ShownLink | null) {
    setRenewing(null);
    if (link) {
      setShownLink({ link, opener: renewing?.opener ?? null });
      return;
    }
    refreshAfterChange();
    setNotice(t('link.gone'));
    focusNoticeNext.current = true;
  }

  function openCurrentLink(player: AdminPlayer, opener: HTMLElement) {
    clearNotices();
    setShowing({ player, opener });
  }

  function closeCurrentLink() {
    restoreFocusTo.current = showing?.opener ?? null;
    setShowing(null);
  }

  /** The player is no longer in the tournament. */
  function currentLinkGone() {
    setShowing(null);
    refreshAfterChange();
    setNotice(t('link.show.gone'));
    focusNoticeNext.current = true;
  }

  /** No readable copy (item 14): the "Nový odkaz" confirmation takes the dialog's place. */
  function renewInstead() {
    setRenewing(showing);
    setShowing(null);
  }

  /** The link leaves the page with its dialog; "Odkaz a QR" reads it again (REG-007 items 8 and 13). */
  function closeShownLink() {
    restoreFocusTo.current = shownLink?.opener ?? null;
    setShownLink(null);
  }

  function openAdd(opener: HTMLElement) {
    clearNotices();
    setForm({ mode: { kind: 'add' }, opener });
  }

  function openEdit(player: AdminPlayer, opener: HTMLElement) {
    clearNotices();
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
    void queryClient.invalidateQueries({ queryKey: duplicatesKey() });
    if (result.kind === 'edited') {
      setNotice(t('notice.edited'));
    } else {
      // The server says where the player went: the pool, or the waitlist when the tournament is full.
      const text = result.status === 'waitlist' ? t('notice.waitlist') : t('notice.added');
      setNotice(result.isDuplicate ? `${text} ${t('notice.duplicate')}` : text);
      // REG-007 item 8: the player's link. The focus goes to its dialog now and to the add button when it closes.
      setShownLink({ link: { ...result.link, name: playerNameText(result.player), after: 'add' }, opener: form?.opener ?? null });
      setForm(null);
      return;
    }
    closeForm();
  }

  function errorText(error: unknown): string {
    if (error instanceof RpcNetworkError) return t('states.error.network');
    if (error instanceof RpcError) return translateErrorCode(error.code);
    return t('states.error.general');
  }

  let body: ReactNode;
  if (players.isError && players.data === undefined) {
    body = (
      <div className="admin-players-error" role="alert">
        <p>{errorText(players.error)}</p>
        <button type="button" className="admin-secondary-button" onClick={() => void players.refetch()}>
          {t('states.error.retry')}
        </button>
      </div>
    );
  } else if (placementFilter !== '' && unplaced === null && (categories.isError || everyone.isError)) {
    // Without the categories nobody can be called unplaced: say so instead of an empty list.
    body = (
      <div className="admin-players-error" role="alert">
        <p>{t('placement.failed')}</p>
        <button type="button" className="admin-secondary-button" onClick={() => void Promise.all([categories.refetch(), everyone.refetch()])}>
          {t('states.error.retry')}
        </button>
      </div>
    );
  } else if (players.isPending || (placementFilter !== '' && unplaced === null)) {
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
        players={sortedRows}
        sort={sort}
        onSort={(key) => setSort((current) => nextSort(current, key))}
        divisions={lookup}
        editDisabled={form !== null}
        onEdit={(player, opener) => openEdit(player, opener)}
        onWithdraw={openWithdraw}
        onDelete={openDelete}
        onShowLink={openCurrentLink}
        onNewLink={openNewLink}
        selectedIds={selection}
        onToggle={toggleOne}
        onToggleAll={toggleShown}
        selectionDisabled={moving}
      />
    );
  }

  return (
    <div className="admin-screen-content admin-players">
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
          {/* ADM-022 item 6: the filter by state, in the toolbar's select control next to the category filter. */}
          <label className="admin-select-wrap">
            <span className="sr-only">{t('state.filter.label')}</span>
            <select value={stateFilter} onChange={(event) => setStateFilter(event.target.value as '' | MemberState)}>
              <option value="">{t('state.filter.all')}</option>
              {MEMBER_STATES.map((state) => (
                <option key={state} value={state}>
                  {t(`state.filter.${state}`)}
                </option>
              ))}
            </select>
            <ChevronDown aria-hidden="true" />
          </label>
          {/* ADM-003 item 6: the attendance filter, the same select control. */}
          <label className="admin-select-wrap">
            <span className="sr-only">{t('arrived.filter.label')}</span>
            <select value={arrivedFilter} onChange={(event) => setArrivedFilter(event.target.value as '' | 'present' | 'missing')}>
              <option value="">{t('arrived.filter.all')}</option>
              <option value="present">{t('arrived.filter.present')}</option>
              <option value="missing">{t('arrived.filter.missing')}</option>
            </select>
            <ChevronDown aria-hidden="true" />
          </label>
          {/* ADM-003 item 6: the status filter, the same select control. */}
          <label className="admin-select-wrap">
            <span className="sr-only">{t('statusFilter.label')}</span>
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as '' | PlayerStatus)}>
              <option value="">{t('statusFilter.all')}</option>
              {STATUSES.map((status) => (
                <option key={status} value={status}>
                  {t(`status.${status}`)}
                </option>
              ))}
            </select>
            <ChevronDown aria-hidden="true" />
          </label>
          {/* ADM-003 item 8: who still needs a category or a group, with how many there are; from here they are ticked and moved. */}
          <label className="admin-select-wrap">
            <span className="sr-only">{t('placement.label')}</span>
            <select value={placementFilter} onChange={(event) => setPlacementFilter(event.target.value as PlacementFilter)}>
              <option value="">{t('placement.all')}</option>
              <option value="noDivision">{unplaced ? t('placement.noDivisionCount', { n: unplaced.noDivision.size }) : t('placement.noDivision')}</option>
              <option value="noGroup">{unplaced ? t('placement.noGroupCount', { n: unplaced.noGroup.size }) : t('placement.noGroup')}</option>
            </select>
            <ChevronDown aria-hidden="true" />
          </label>
          {/* DET-007 item 4: the filter by the column "Overenie SSTZ". */}
          <label className="admin-select-wrap">
            <span className="sr-only">{t('detection.filter.label')}</span>
            <select value={verificationFilter} onChange={(event) => setVerificationFilter(event.target.value as '' | Verification)}>
              <option value="">{t('detection.filter.all')}</option>
              {VERIFICATIONS.map((value) => (
                <option key={value} value={value}>
                  {t(`detection.value.${value}`)}
                </option>
              ))}
            </select>
            <ChevronDown aria-hidden="true" />
          </label>
          {everyone.data !== undefined && <strong className="admin-arrived-count admin-sstz-count">{t('detection.count', { n: redFlags })}</strong>}
          {everyone.data !== undefined && <strong className="admin-arrived-count admin-sstz-count">{t('detection.verifiedCount', { n: orangeFlags })}</strong>}
          {/* ADM-021 item 5: only once the whole list is known, so it never says 0 while loading. */}
          {everyone.data !== undefined && (
            <strong className="admin-arrived-count">
              {t('arrived.count', { present: presentCount, total: expected.length })}
            </strong>
          )}
          <div className="admin-player-actions">
            <button type="button" className="admin-secondary-button" onClick={(event) => setImporting({ opener: event.currentTarget })} disabled={form !== null || importing !== null || rowDialogOpen}>
              {t('import.open')}
            </button>
            <button type="button" className="admin-primary-button" onClick={(event) => openAdd(event.currentTarget)} disabled={form !== null}>
              <Plus aria-hidden="true" />
              {t('form.openAdd')}
            </button>
          </div>
        </div>
        <PendingReview
          waiting={waiting}
          everyone={everyone.data ?? []}
          loaded={everyone.data !== undefined}
          loadFailed={everyone.isError}
          activeCount={activeCount}
          actionToken={actionToken}
          dialogOpen={rowDialogOpen}
          onAcceptStart={clearNotices}
          onChanged={refreshAfterChange}
          onRefuse={openWithdraw}
          onRetryLoad={() => void everyone.refetch()}
          refuseDisabled={rowDialogOpen || form !== null}
        />
        <DuplicatePairs
          disabled={rowDialogOpen || form !== null || moving}
          actionToken={actionToken}
          onMerged={(removedId) => {
            // A merged-away record leaves the bulk selection: the server no longer has him (REG-004 AC2).
            setSelected((current) => {
              if (!current.has(removedId)) return current;
              const next = new Set(current);
              next.delete(removedId);
              return next;
            });
          }}
        />
        <SharedNames
          players={everyone.data ?? []}
          divisionNames={new Map(divisionOptions.map((division) => [division.id, division.name]))}
          editDisabled={form !== null || rowDialogOpen}
          onEdit={(player, opener) => openEdit(player, opener)}
        />
        <OddNicknames players={everyone.data ?? []} editDisabled={form !== null || rowDialogOpen} onEdit={(player, opener) => openEdit(player, opener)} />
        {notice && (
          <p
            className="admin-players-notice"
            role="status"
            tabIndex={-1}
            ref={(element) => {
              if (element && focusNoticeNext.current) {
                focusNoticeNext.current = false;
                element.focus();
              }
            }}
          >
            {notice}
          </p>
        )}
        {selection.size > 0 && (
          <BulkMoveBar
            selectedIds={[...selection]}
            hiddenCount={hiddenCount}
            divisions={divisionOptions}
            onStart={() => {
              clearNotices();
              setMoving(true);
            }}
            onEnd={() => setMoving(false)}
            onMoved={moved}
            onRefreshList={refreshAfterChange}
          />
        )}
        {withdrawing && <WithdrawDialog key={withdrawing.player.id} player={withdrawingNow ?? withdrawing.player} onCancel={cancelWithdraw} onDone={withdrawDone} onRefresh={refreshAfterChange} />}
        {deleting && <DeleteDialog key={deleting.player.id} player={deletingNow ?? deleting.player} onCancel={cancelDelete} onDone={deleteDone} onRefresh={refreshAfterChange} />}
        {renewing && <NewLinkDialog key={renewing.player.id} player={renewing.player} onCancel={cancelNewLink} onDone={newLinkDone} />}
        {showing && <CurrentLinkDialog key={showing.player.id} player={showing.player} onClose={closeCurrentLink} onGone={currentLinkGone} onRenew={renewInstead} />}
        {shownLink && <PersonalLinkDialog link={shownLink.link} onClose={closeShownLink} />}
        {importing && (
          <ImportDialog
            players={everyone.data ?? []}
            onClose={() => {
              importOpener.current = importing.opener;
              setImporting(null);
            }}
            onSaved={refreshAfterChange}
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
        {players.isError && players.data !== undefined && (
          <p className="admin-form-error" role="alert">
            {t('states.error.refresh')}
          </p>
        )}
        {body}
        {/* The count only once an answer is shown: never "0" while the list is loading or after a failed answer. */}
        {players.data !== undefined && !players.isError && (placementFilter === '' || unplaced !== null) && (
          <div className="admin-table-footer">
            <span>{t('footer.shown', { count: rows.length })}</span>
            {/* ADM-022 item 6: the count of each state, next to the shown count; admin-only. */}
            {everyone.data !== undefined && (
              <span className="admin-state-counts">
                {MEMBER_STATES.map((state) => (
                  <span key={state}>{t('state.count', { state: t(`state.${state}`), n: stateCount(state) })}</span>
                ))}
              </span>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
