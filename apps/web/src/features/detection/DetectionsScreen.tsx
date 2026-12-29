import './detection.css';
import '../players/players.css';

import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, ChevronRight, CircleAlert, ExternalLink, Play, RefreshCw, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDate, formatDateTime, formatTime } from '@/lib/format';
import { translateErrorCode } from '@/lib/i18n';
import { RpcError } from '@/lib/rpc';
import { adminKey, adminRequest } from '../admin/admin-api';
import { divisionsKey } from '../divisions/divisions-api';
import { EmptyState, PanelHeading } from '../admin/shared';
import { ClubToggle } from '../players/ClubToggle';
import { playersListPrefix, setMemberState } from '../players/players-api';
import { DecisionControls, PersonDecision } from './Decisions';
import {
  checkAll,
  checkPlayer,
  detectionsKey,
  fetchDetections,
  runNow,
  setAutoCheck,
  setLicence,
  setSwitch,
  type DetectionGroup,
  type DetectionPerson,
  type DetectionPlayer,
  type Detections,
} from './detection-api';
import { GROUPS, shownPlayers, sortGroup, type DetectionFilter, type LicenceFilter, type LicenceSort } from './detection-model';

/** How often the answer is read again while the queue works or waits, and otherwise (new registrations). */
const BUSY_MS = 5_000;
const IDLE_MS = 30_000;

type Offer = 'sstz' | 'off';

/** A change of state takes a player out of a category and group: everything that shows them is read again. */
function refreshPools(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: playersListPrefix() });
  void queryClient.invalidateQueries({ queryKey: divisionsKey });
  void queryClient.invalidateQueries({ queryKey: adminKey('groups') });
  void queryClient.invalidateQueries({ queryKey: adminKey('players', 'target-groups') });
}

/** One write and its refusal, so the text stands beside the button that was tapped. */
function useWrite() {
  const { t } = useTranslation('detections');
  const { t: tp } = useTranslation('players');
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: (call: () => Promise<unknown>) => adminRequest(queryClient, call),
    onMutate: () => setError(null),
    onError: (err) => {
      if (!(err instanceof RpcError)) return setError(t('error.failed'));
      if (err.code !== 'INVALID_STATE' && err.code !== 'CONFLICT') return setError(translateErrorCode(err.code));
      if (err.field === 'detectionOn' || err.field === 'register' || err.field === 'status') return setError(t(`error.${err.field}`));
      // DET-008 item 7: the people or the decision changed meanwhile.
      if (err.code === 'CONFLICT') return setError(t('error.conflict'));
      // ADM-022 item 4: the state toggle's own refusal, said as in the players list.
      return setError(err.field === 'state' ? tp('state.refused') : translateErrorCode(err.code));
    },
    // Also after a refusal or a lost answer: the screen may be old, or the change may be saved.
    onSettled: () => queryClient.invalidateQueries({ queryKey: detectionsKey }),
  });
  return { run: mutation.mutate, busy: mutation.isPending, error };
}

/**
 * The console's "Detekcie" (DET-006, DET-011): who was found in the SSTZ register, with the licence and the evidence, and
 * the organiser's switches. Composed from the console's panel, filters, select, table and buttons (ADR 0015). The search
 * and the filters stay in component state: a name never goes into the address bar or the logs.
 */
export function DetectionsScreen({ playerId, onShowAll }: { playerId?: string; onShowAll?: () => void } = {}) {
  const { t } = useTranslation('detections');
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<DetectionFilter>('marked');
  const [licence, setLicenceFilter] = useState<LicenceFilter>('');
  const [sort, setSort] = useState<LicenceSort>(null);
  /** The groups the organiser opened or closed; "Na kontrolu" is open first (item 2). */
  const [opened, setOpened] = useState<Partial<Record<DetectionGroup, boolean>>>({});

  const query = useQuery({
    queryKey: detectionsKey,
    queryFn: () => adminRequest(queryClient, fetchDetections),
    retry: false,
    refetchInterval: (q) => {
      const state = (q.state.data as Detections | undefined)?.queue.state;
      return state === 'running' || state === 'waiting' ? BUSY_MS : IDLE_MS;
    },
  });

  const write = useWrite();
  /** DET-011 Default: the move a licence set by hand offers, by player. Kept here so no filter can take it away. */
  const [offers, setOffers] = useState<Readonly<Record<string, Offer>>>({});

  if (query.isPending) {
    return <p className="detection-status" role="status">{t('loading')}</p>;
  }
  if (!query.data) {
    return (
      <div className="detection-status" role="alert">
        <CircleAlert aria-hidden="true" />
        <strong>{t('loadFailed')}</strong>
        <button type="button" className="admin-secondary-button" onClick={() => void query.refetch()}>
          {t('retry')}
        </button>
      </div>
    );
  }

  const { detectionOn, available, registerUrl, queue, players } = query.data;
  const canCheck = detectionOn && available;
  /** DET-007: the one player the players list opened, until the desk looks for somebody else. */
  const only = players.find((player) => player.id === playerId);
  const shown = only ? [only] : shownPlayers(players, { search, filter, licence });
  const showAll = () => {
    if (playerId) onShowAll?.();
  };
  /** DET-006 item 9: from a group whose players are all hidden. The licence select is a filter too, or they would stay hidden. */
  const showHidden = (group: DetectionGroup) => {
    setSearch('');
    setFilter('all');
    setLicenceFilter('');
    showAll();
    setOpened({ ...opened, [group]: true });
  };
  const narrowed = only !== undefined || search.trim() !== '' || licence !== '' || (filter !== 'marked' && filter !== 'all');
  const isOpen = (group: DetectionGroup) => opened[group] ?? (narrowed || group === 'to_check');
  const SortIcon = sort === 'asc' ? ArrowUp : sort === 'desc' ? ArrowDown : ArrowUpDown;

  return (
    <section className="detection-screen" aria-label={t('title')}>
      <div className="admin-panel">
        <PanelHeading
          eyebrow={t('eyebrow')}
          title={t('register')}
          action={
            <label className="detection-switch">
              <input
                type="checkbox"
                role="switch"
                checked={detectionOn}
                disabled={write.busy}
                onChange={(event) => {
                  const on = event.target.checked;
                  write.run(() => setSwitch(on));
                }}
              />
              <span>{t('switch')}</span>
            </label>
          }
        />
        {!detectionOn && <p className="detection-off" role="status">{t('off')}</p>}
        {!available && <p className="detection-off" role="status">{t('unavailable')}</p>}
        <p className="detection-progress">
          <strong>{t('progress', { checked: queue.checked, total: queue.total })}</strong>
          <span role="status">
            {queue.state === 'waiting' && queue.waitUntil ? t('queue.waitingUntil', { time: formatTime(queue.waitUntil) }) : t(`queue.${queue.state}`)}
          </span>
        </p>
        <progress className="detection-bar" max={Math.max(queue.total, 1)} value={queue.checked} aria-label={t('progressLabel')} />
        <div className="detection-actions">
          <button type="button" className="admin-primary-button" disabled={!canCheck || write.busy} onClick={() => write.run(runNow)}>
            <Play aria-hidden="true" />
            {t('run')}
          </button>
          <button type="button" className="admin-secondary-button" disabled={!canCheck || write.busy} onClick={() => write.run(checkAll)}>
            {t('checkAll')}
          </button>
        </div>
        {write.error && <p className="admin-form-error" role="alert">{write.error}</p>}
        {query.isError && <p className="detection-off" role="status">{t('stale')}</p>}
      </div>

      <div className="admin-panel">
        <div className="detection-filters">
          <label className="admin-search">
            <Search aria-hidden="true" />
            <input type="search" value={search} aria-label={t('search')} placeholder={t('search')} autoComplete="off" onChange={(e) => {
              setSearch(e.target.value);
              showAll();
              setOpened({});
            }} />
          </label>
          <label className="admin-select-wrap">
            <span className="sr-only">{t('filter.label')}</span>
            <select
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value as DetectionFilter);
                showAll();
                setOpened({});
              }}
            >
              <option value="marked">{t('filter.marked')}</option>
              {GROUPS.map((group) => (
                <option key={group} value={group}>{t(`group.${group}`)}</option>
              ))}
              <option value="all">{t('filter.all')}</option>
            </select>
            <ChevronDown aria-hidden="true" />
          </label>
          <label className="admin-select-wrap">
            <span className="sr-only">{t('licenceFilter.label')}</span>
            <select
              value={licence}
              onChange={(e) => {
                setLicenceFilter(e.target.value as LicenceFilter);
                showAll();
                setOpened({});
              }}
            >
              <option value="">{t('licenceFilter.all')}</option>
              <option value="active">{t('licenceFilter.active')}</option>
              <option value="inactive">{t('licenceFilter.inactive')}</option>
            </select>
            <ChevronDown aria-hidden="true" />
          </label>
        </div>

        {only && (
          <button type="button" className="admin-secondary-button detection-show-all" onClick={showAll}>
            {t('showAll')}
          </button>
        )}
        <table className="detection-table">
          <thead>
            <tr>
              <th scope="col">{t('column.player')}</th>
              <th scope="col" aria-sort={sort === 'asc' ? 'ascending' : sort === 'desc' ? 'descending' : 'none'}>
                <button type="button" onClick={() => setSort(sort === 'asc' ? 'desc' : 'asc')}>
                  {t('column.licence')}
                  <SortIcon aria-hidden="true" />
                </button>
              </th>
            </tr>
          </thead>
          {GROUPS.map((group) => {
            const inGroup = players.filter((player) => player.group === group);
            const rows = sortGroup(inGroup.filter((player) => offers[player.id] || shown.includes(player)), group, sort);
            const open = isOpen(group) || rows.some((player) => offers[player.id]);
            const Chevron = open ? ChevronDown : ChevronRight;
            return (
              <tbody key={group}>
                <tr className="detection-group">
                  <th colSpan={2} scope="colgroup">
                    <button type="button" aria-expanded={open} onClick={() => setOpened({ ...opened, [group]: !open })}>
                      <Chevron aria-hidden="true" />
                      {/* Items 2 and 9: the count is of all players, whatever the search and the filters show. */}
                      {t(rows.length < inGroup.length ? 'groupCountShown' : 'groupCount', {
                        group: t(`group.${group}`),
                        total: inGroup.length,
                        shown: rows.length,
                      })}
                    </button>
                  </th>
                </tr>
                {open && inGroup.length > 0 && rows.length === 0 && (
                  <tr className="detection-hidden">
                    <td colSpan={2}>
                      <span>{t('hidden', { count: inGroup.length })}</span>
                      <button type="button" className="admin-secondary-button" onClick={() => showHidden(group)}>
                        {t('showHidden')}
                      </button>
                    </td>
                  </tr>
                )}
                {open &&
                  rows.map((player) => (
                    <PlayerRows
                      key={player.id}
                      player={player}
                      registerUrl={registerUrl}
                      canCheck={canCheck}
                      offer={offers[player.id] ?? null}
                      setOffer={(offer) =>
                        setOffers((current) => {
                          const { [player.id]: _previous, ...rest } = current;
                          return offer ? { ...rest, [player.id]: offer } : rest;
                        })
                      }
                    />
                  ))}
              </tbody>
            );
          })}
        </table>
        {shown.length === 0 && (
          <EmptyState icon={<Search />} title={t('empty.title')} detail={t(search.trim() ? 'empty.search' : 'empty.filter')} />
        )}
      </div>
    </section>
  );
}

interface PlayerRowsProps {
  player: DetectionPlayer;
  registerUrl: string;
  canCheck: boolean;
  offer: Offer | null;
  setOffer: (offer: Offer | null) => void;
}

/** One player: the name and the "Licencia" column, then the evidence and the switches across both columns. */
function PlayerRows({ player, registerUrl, canCheck, offer, setOffer }: PlayerRowsProps) {
  const { t } = useTranslation('detections');
  const queryClient = useQueryClient();
  const { run, busy, error } = useWrite();

  function pickLicence(override: boolean | null) {
    if (override === player.licenceOverride) return;
    setOffer(null);
    run(async () => {
      const { player: after } = await setLicence(player.id, override);
      const confirmed = after.decision === 'confirmed' || after.memberState === 'sstz';
      // A withdrawn player does not change pool; an unknown or missing licence says nothing to offer.
      if (!confirmed || after.status === 'withdrawn') return;
      if (after.licence.status === 'active' && after.memberState !== 'sstz') setOffer('sstz');
      else if (after.licence.status === 'inactive' && after.memberState === 'sstz') setOffer('off');
    });
  }

  /** DET-008: a decision can move the player to or from SSTZ, so the lists are read again. */
  const decideRun = (call: () => Promise<unknown>) =>
    run(async () => {
      setOffer(null);
      try {
        await call();
      } finally {
        refreshPools(queryClient);
      }
    });

  const licenceText = () => {
    const { status, until, byHand } = player.licence;
    if (status === 'none') return '—';
    if (status === 'several') return t('licence.several');
    const date = until ? formatDate(until) : '';
    const text = status === 'unknown' ? t('licence.unknown') : date ? t(`licence.${status}Date`, { date }) : t(`licence.${status}`);
    return byHand ? `${text} · ${t('byHand')}` : text;
  };
  const about = [player.age === null ? null : t('age', { count: player.age }), player.sex === null ? null : t(`sex.${player.sex}`), player.status === 'active' ? null : t(`status.${player.status}`)]
    .filter(Boolean)
    .join(' · ');

  return (
    <>
      <tr className="detection-player">
        <th scope="row">
          <strong>{player.name}</strong>
          {player.memberState === 'sstz' ? (
            <span className="detection-flag detection-flag-verified">{t('flag.verified')}</span>
          ) : (
            player.flag && <span className="detection-flag">{t(`flag.${player.flag}`)}</span>
          )}
          {/* DET-006 item 11: checked and not in the register; a decision or a later finding replaces it. */}
          {player.state === 'none' && player.decision === null && player.memberState !== 'sstz' && (
            <span className="detection-flag detection-flag-none">{t('flag.notFound')}</span>
          )}
          <span className="detection-about">{about}</span>
        </th>
        <td>{licenceText()}</td>
      </tr>
      <tr className="detection-detail">
        <td colSpan={2}>
          {player.group === 'confirmed' && player.decision === null && (
            <p>{t('markedByHand', { state: t(`state.${player.memberState}`) })}</p>
          )}
          <p className="detection-about">
            {player.checkedAt ? t('checkedAt', { time: formatDateTime(player.checkedAt) }) : t(`check.${player.state === 'waiting' ? 'waiting' : 'unchecked'}`)}
          </p>
          {player.state === 'manual_review' && player.reason && (
            <p className="detection-review">
              <CircleAlert aria-hidden="true" />
              <span>{t(`reason.${player.reason}`)}</span>
              <RegisterLink href={registerUrl} label={t('openRegister')} name={t('openRegisterFor', { who: player.name })} />
            </p>
          )}
          {player.people.length > 0 && (
            <ul className="detection-people">
              {player.people.map((person) => (
                <Person key={person.number} person={person} confirmed={player.decision === 'confirmed' && player.decidedNumbers.includes(person.number)}>
                  <PersonDecision player={player} person={person} busy={busy} run={decideRun} />
                </Person>
              ))}
            </ul>
          )}
          {player.foundCount > player.people.length && <p className="detection-about">{t('more', { count: player.foundCount - player.people.length })}</p>}

          <DecisionControls player={player} busy={busy} run={decideRun} />

          {/* DET-011 item 1: the state Off / Klub / SSTZ by hand, as in the players list. */}
          {player.status !== 'withdrawn' && (
            <ClubToggle player={player} disabled={busy} onChanged={() => void queryClient.invalidateQueries({ queryKey: detectionsKey })} />
          )}

          <div className="detection-controls">
            <span className="detection-options" role="group" aria-label={t('override.group', { name: player.name })}>
              {([null, true, false] as const).map((value) => (
                <button key={String(value)} type="button" aria-pressed={player.licenceOverride === value} disabled={busy} onClick={() => pickLicence(value)}>
                  {t(value === null ? 'override.register' : value ? 'override.active' : 'override.inactive')}
                </button>
              ))}
            </span>
            <label className="detection-switch">
              <input
                type="checkbox"
                role="switch"
                checked={player.autoCheck}
                disabled={busy}
                aria-label={t('autoCheckFor', { name: player.name })}
                onChange={(event) => {
                  const on = event.target.checked;
                  run(() => setAutoCheck(player.id, on));
                }}
              />
              <span>{t('autoCheck')}</span>
            </label>
            <button
              type="button"
              className="admin-secondary-button"
              disabled={!canCheck || busy || player.status === 'withdrawn'}
              aria-label={t('checkAgainFor', { name: player.name })}
              onClick={() => run(() => checkPlayer(player.id))}
            >
              <RefreshCw aria-hidden="true" />
              {t('checkAgain')}
            </button>
          </div>
          {error && <p className="admin-form-error" role="alert">{error}</p>}
          {offer && (
            <div className="detection-offer" role="group" aria-label={t(`offer.${offer}`)}>
              <p>{t(`offer.${offer}`)}</p>
              <button
                type="button"
                className="admin-secondary-button"
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    try {
                      await setMemberState(player.id, offer);
                      setOffer(null);
                    } finally {
                      refreshPools(queryClient);
                    }
                  })
                }
              >
                {t(`offer.${offer}Accept`)}
              </button>
              <button type="button" className="admin-secondary-button" onClick={() => setOffer(null)}>
                {t('offer.keep')}
              </button>
            </div>
          )}
        </td>
      </tr>
    </>
  );
}

function RegisterLink({ href, label, name }: { href: string; label: string; name: string }) {
  return (
    <a className="detection-link" href={href} target="_blank" rel="noopener noreferrer" aria-label={name}>
      {label}
      <ExternalLink aria-hidden="true" />
    </a>
  );
}

/** DET-006 items 3 and 5: one person of the register, with the notes that never hide anyone. */
function Person({ person, confirmed, children }: { person: DetectionPerson; confirmed: boolean; children: ReactNode }) {
  const { t } = useTranslation('detections');
  return (
    <li className="detection-person">
      <strong>{person.name}</strong>
      {person.likely && <span className="detection-likely">{t('person.likely')}</span>}
      {confirmed && <span className="detection-likely">{t('person.confirmed')}</span>}
      <span>{[t('person.number', { number: person.number }), person.birthYear, person.club].filter(Boolean).join(' · ')}</span>
      <span>
        {t('person.licenceLine', {
          date: person.licenceUntil ? t('person.licenceUntil', { date: formatDate(person.licenceUntil) }) : t('person.licenceNoDate'),
          status: t(`person.licence.${person.licence}`),
        })}
      </span>
      {person.notes.map((note) => (
        <span key={note} className="detection-note">
          <CircleAlert aria-hidden="true" />
          {t(`note.${note}`)}
        </span>
      ))}
      {person.registerUrl && <RegisterLink href={person.registerUrl} label={t('openRegister')} name={t('openRegisterFor', { who: `${person.name}, ${t('person.number', { number: person.number })}` })} />}
      {children}
    </li>
  );
}
