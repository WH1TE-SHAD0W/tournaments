import './audit.css';
import '../players/players.css';

import { useMemo, useState } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, CircleAlert, ClipboardList, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDateTime } from '@/lib/format';
import { adminRequest } from '../admin/admin-api';
import { EmptyState, PanelHeading } from '../admin/shared';
import {
  AUDIT_PAGE_SIZE,
  auditKey,
  auditMatchesKey,
  auditPlayersKey,
  fetchAuditPage,
  fetchMatchOptions,
  fetchPlayerOptions,
  type AuditFilter,
} from './audit-api';
import { AUDIT_KINDS, isAuditKind, kindLocaleKey } from './audit-kinds';
import { playerNameText } from '@/lib/player-name';

/**
 * The admin's audit log (ADM-005 AC2): newest first, a page of 50 at a time, filtered by match, player and kind.
 * The prototype's text search is left out: the server answers only the three exact filters, so a search would not be
 * honest. Rows show the kind, who did it, the match and player when the entry names them, and when. Before and after
 * values are not shown here, and no token, PIN or registration key is ever in the answer (ADM-005 AC3).
 */
export function AuditScreen() {
  const { t } = useTranslation('audit');
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<AuditFilter>({});
  const [offset, setOffset] = useState(0);

  const page = useQuery({
    queryKey: auditKey(filter, offset),
    queryFn: () => adminRequest(queryClient, () => fetchAuditPage(filter, offset)),
    retry: false,
    placeholderData: keepPreviousData,
  });
  const matches = useQuery({
    queryKey: auditMatchesKey(),
    queryFn: () => adminRequest(queryClient, fetchMatchOptions),
    retry: false,
    staleTime: 60_000,
  });
  const players = useQuery({
    queryKey: auditPlayersKey(),
    queryFn: () => adminRequest(queryClient, fetchPlayerOptions),
    retry: false,
    staleTime: 60_000,
  });

  const collator = useMemo(() => new Intl.Collator('sk'), []);
  const matchOptions = useMemo(
    () => [...(matches.data ?? [])].sort((a, b) => collator.compare(a.label, b.label)),
    [matches.data, collator],
  );
  const playerOptions = useMemo(
    () => [...(players.data ?? [])].sort((a, b) => collator.compare(a.name, b.name)),
    [players.data, collator],
  );
  const matchLabels = useMemo(
    () => new Map((matches.data ?? []).map((m) => [m.id, m.label])),
    [matches.data],
  );
  const playerNames = useMemo(
    () => new Map((players.data ?? []).map((p) => [p.id, playerNameText(p)])),
    [players.data],
  );

  const filtered = Boolean(filter.matchId || filter.playerId || filter.kind);
  const entries = page.data?.entries ?? [];
  const total = page.data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE));
  const currentPage = Math.floor(offset / AUDIT_PAGE_SIZE) + 1;

  /** A new filter starts again from the newest entry. */
  const changeFilter = (next: AuditFilter) => {
    setFilter(next);
    setOffset(0);
  };

  const matchName = (id: string | null) => (id ? matchLabels.get(id) : undefined);
  const playerName = (id: string | null) => (id ? playerNames.get(id) : undefined);
  const kindLabel = (kind: string) =>
    isAuditKind(kind) ? t(`kind.${kindLocaleKey(kind)}` as 'kind.other') : t('kind.other');

  // The stored "who" (ADM-005 AC1) keeps the English "referee: <name> (<device>)" and "system"; the row shows them
  // in Slovak (#1020 F4). An admin's email is shown as it is.
  const actorLabel = (who: string) => {
    const referee = /^referee:\s*(.*)$/s.exec(who);
    if (referee) return t('row.referee', { who: referee[1] });
    if (who === 'system') return t('row.system');
    return who;
  };

  const body = (() => {
    if (page.isPending) {
      return (
        <p className="audit-status" role="status">
          {t('states.loading')}
        </p>
      );
    }
    if (page.isError && page.data === undefined) {
      return (
        <div className="audit-status" role="alert">
          <CircleAlert aria-hidden="true" />
          <strong>{t('states.error.title')}</strong>
          <span>{t('states.error.detail')}</span>
          <button type="button" className="audit-clear" onClick={() => void page.refetch()}>
            {t('states.error.retry')}
          </button>
        </div>
      );
    }
    if (entries.length === 0) {
      return filtered ? (
        <EmptyState
          icon={<Search />}
          title={t('states.noMatch.title')}
          detail={t('states.noMatch.detail')}
        />
      ) : (
        <EmptyState
          icon={<ClipboardList />}
          title={t('states.empty.title')}
          detail={t('states.empty.detail')}
        />
      );
    }
    return (
      <ol className="audit-list" aria-label={t('list')}>
        {entries.map((entry) => {
          return (
            <li key={entry.id} className="audit-row">
              <span className="audit-row-icon" aria-hidden="true">
                <ClipboardList />
              </span>
              <div className="audit-row-copy">
                <strong>{kindLabel(entry.what)}</strong>
                <span>{actorLabel(entry.who)}</span>
                {matchName(entry.matchId) && (
                  <span>{t('row.match', { label: matchName(entry.matchId) ?? '' })}</span>
                )}
                {playerName(entry.playerId) && (
                  <span>{t('row.player', { name: playerName(entry.playerId) ?? '' })}</span>
                )}
              </div>
              <time dateTime={entry.createdAt}>{formatDateTime(entry.createdAt)}</time>
            </li>
          );
        })}
      </ol>
    );
  })();

  return (
    <section className="audit-screen" aria-label={t('title')}>
      <div className="admin-panel">
        <PanelHeading
          eyebrow={t('eyebrow')}
          title={t('title')}
          action={
            page.data !== undefined && (
              <span className="admin-muted-count">{t('count', { count: total })}</span>
            )
          }
        />
        <div className="audit-filters">
          <label className="admin-select-wrap">
            <span className="sr-only">{t('filter.match.label')}</span>
            <select
              value={filter.matchId ?? ''}
              onChange={(event) =>
                changeFilter({ ...filter, matchId: event.target.value || undefined })
              }
              disabled={matches.isError}
            >
              <option value="">{t('filter.match.all')}</option>
              {matchOptions.map((match) => (
                <option key={match.id} value={match.id}>
                  {match.label}
                </option>
              ))}
            </select>
            <ChevronDown aria-hidden="true" />
          </label>
          <label className="admin-select-wrap">
            <span className="sr-only">{t('filter.player.label')}</span>
            <select
              value={filter.playerId ?? ''}
              onChange={(event) =>
                changeFilter({ ...filter, playerId: event.target.value || undefined })
              }
              disabled={players.isError}
            >
              <option value="">{t('filter.player.all')}</option>
              {playerOptions.map((player) => (
                <option key={player.id} value={player.id}>
                  {playerNameText(player)}
                </option>
              ))}
            </select>
            <ChevronDown aria-hidden="true" />
          </label>
          <label className="admin-select-wrap">
            <span className="sr-only">{t('filter.kind.label')}</span>
            <select
              value={filter.kind ?? ''}
              onChange={(event) =>
                changeFilter({ ...filter, kind: event.target.value || undefined })
              }
            >
              <option value="">{t('filter.kind.all')}</option>
              {AUDIT_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {kindLabel(kind)}
                </option>
              ))}
            </select>
            <ChevronDown aria-hidden="true" />
          </label>
          {filtered && (
            <button type="button" className="audit-clear" onClick={() => changeFilter({})}>
              {t('filter.clear')}
            </button>
          )}
        </div>
        {(matches.isError || players.isError) && (
          <p className="audit-notice">{t('filter.failed')}</p>
        )}
        {page.isError && page.data !== undefined && (
          <p className="audit-notice" role="status">
            {t('states.stale')}
          </p>
        )}
        {body}
        {page.data !== undefined && total > 0 && (
          <nav className="audit-pager" aria-label={t('pager.label')}>
            <button
              type="button"
              onClick={() => setOffset(Math.max(0, offset - AUDIT_PAGE_SIZE))}
              disabled={offset === 0 || page.isPlaceholderData}
            >
              {t('pager.previous')}
            </button>
            <span>{t('pager.page', { page: currentPage, pages: pageCount })}</span>
            <button
              type="button"
              onClick={() => setOffset(offset + AUDIT_PAGE_SIZE)}
              disabled={offset + AUDIT_PAGE_SIZE >= total || page.isPlaceholderData}
            >
              {t('pager.next')}
            </button>
          </nav>
        )}
      </div>
      <div className="audit-info">
        <CircleAlert aria-hidden="true" />
        <span>{t('info')}</span>
      </div>
    </section>
  );
}
