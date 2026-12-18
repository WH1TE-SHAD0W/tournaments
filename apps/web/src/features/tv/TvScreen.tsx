import '../dashboard/dashboard.css';
import './tv.css';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { liveKeys, type LiveScore } from '@/lib/live';
import { fetchStandings, type PublicStandings } from '../dashboard/public-api';
import { usePublicLive } from '../dashboard/usePublicLive';
import { eventDateLabel, useTournament } from '../dashboard/useTournament';
import { tvSlideAt, type TvView } from './rotation';
import { fetchTables, type PublicTable } from './tv-api';

/** While a read fails the TV asks again this often: it has no controls, so nobody can press "retry" (DSH-007 item 1). */
export const TV_RETRY_MS = 3_000;
/** How often the screen looks at the clock to move the rotation on. */
export const TV_TICK_MS = 1_000;

export interface TvScreenProps {
  /** The clock, injected so tests can drive the rotation; `Date.now` by default. */
  now?: () => number;
}

const retryOnError = (query: { state: { status: string } }) => (query.state.status === 'error' ? TV_RETRY_MS : false);

/** The time since the screen opened, read from the injected clock once a second. */
function useElapsed(now: () => number): number {
  const [start] = useState(now);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setElapsed(now() - start), TV_TICK_MS);
    return () => clearInterval(id);
  }, [now, start]);
  return elapsed;
}

/**
 * TV mode (DSH-007), ported from the prototype's `LiveTvMode` for a plain browser at 1920×1080: large type, high
 * contrast and no controls (no links, buttons or sound; the prototype's "Späť na turnaj" is not built). One card per
 * table with full names (item 5) and the points, live through the shared socket (`lib/live`). Every 2 minutes the
 * group standings show for 20 s (item 4). The card's other parts, two pages, the bracket and the offline badge come
 * with their own issues.
 */
export function TvScreen({ now = Date.now }: TvScreenProps) {
  const { t } = useTranslation('tv');
  const tournament = useTournament().data;
  const tables = useQuery({
    queryKey: liveKeys.tables(),
    queryFn: ({ signal }) => fetchTables(signal),
    refetchInterval: retryOnError,
  });
  const standings = useQuery({
    queryKey: liveKeys.standings(),
    queryFn: ({ signal }) => fetchStandings(signal),
    refetchInterval: retryOnError,
  });
  const refetchTables = tables.refetch;
  const refetchStandings = standings.refetch;
  const live = usePublicLive(() => {
    void refetchTables({ cancelRefetch: false });
    void refetchStandings({ cancelRefetch: false });
  });

  const groups = (standings.data?.divisions ?? []).flatMap((division) =>
    division.groups.map((group) => ({ division, group })),
  );
  const slide = tvSlideAt(useElapsed(now), { standings: groups.length > 0, bracket: false });
  const view: TvView = slide.view;

  const upper = (text: string) => text.toLocaleUpperCase('sk');
  const year = tournament ? tournament.date.slice(0, 4) : '';

  return (
    <main className="tv-mode" data-view={view}>
      <header className="tv-header">
        <span className="brand">
          <span className="brand-mark" aria-hidden="true"><span /><span /><span /></span>
          <span>{t('brand.name')}<span className="brand-period">{t('brand.period')}</span></span>
        </span>
        {tournament && (
          <span className="tv-event-name">
            {upper(tournament.name)} <span aria-hidden="true">{t('separator')}</span> {upper(tournament.venue)}
          </span>
        )}
        <div className="tv-live"><span className="live-pulse" aria-hidden="true" />{t('live')}</div>
      </header>
      <section className="tv-title">
        {tournament && (
          <span className="eyebrow">
            {eventDateLabel(tournament.date)} {t('separator')} {upper(tournament.venue)}
          </span>
        )}
        <h1>{view === 'standings' ? t('title.standings') : t('title.tables')}</h1>
        <p>{t('subtitle')}</p>
      </section>

      {view === 'standings' ? <TvStandings groups={groups} /> : <TvTables query={tables} live={live} />}

      <footer className="tv-footer">
        <span>{t('brand.name')}<span className="brand-period">{t('brand.period')}</span> {t('brand.series')}</span>
        {tournament && <span>{upper(tournament.name)} {t('separator')} {year}</span>}
      </footer>
    </main>
  );
}

function TvTables({
  query,
  live,
}: {
  query: { data?: { tables: PublicTable[] }; isPending: boolean; isError: boolean };
  live: Map<string, LiveScore>;
}) {
  const { t } = useTranslation('tv');
  if (query.isPending) return <p className="tv-state" role="status">{t('tables.loading')}</p>;
  if (query.isError && !query.data) return <p className="tv-state" role="alert">{t('tables.error')}</p>;
  const tables = query.data?.tables ?? [];
  if (tables.length === 0) return <p className="tv-state" role="status">{t('tables.empty')}</p>;
  return (
    <section className="tv-courts" aria-label={t('tables.label')}>
      {tables.map((table) => (
        <TvTableCard key={table.id} table={table} live={table.current ? live.get(table.current.matchId) : undefined} />
      ))}
    </section>
  );
}

/** One table: its label and, while a match is in play, both full names with the points of the set in play. */
function TvTableCard({ table, live }: { table: PublicTable; live: LiveScore | undefined }) {
  const { t } = useTranslation('tv');
  const current = table.current;
  const points = live && current && live.match === current.matchId ? live.points : current?.points;
  const pill =
    current?.bestOf === 3
      ? t('table.bestOf3')
      : current?.bestOf === 5
        ? t('table.bestOf5')
        : current?.bestOf === 7
          ? t('table.bestOf7')
          : null;
  return (
    <article
      className={`tv-court-card ${current ? 'tv-active-session' : ''}`}
      data-table-id={table.id}
      aria-label={t('table.label', { label: table.label })}
    >
      <div className="tv-court-top">
        <span>{t('table.label', { label: table.label })}</span>
        {pill && <span className="tv-game-pill">{pill}</span>}
      </div>
      {current ? (
        <>
          <div className="tv-player-row">
            <span className="tv-player-name">{current.playerA ?? t('table.unknownPlayer')}</span>
            <strong>{points?.[0] ?? 0}</strong>
          </div>
          <div className="tv-player-row">
            <span className="tv-player-name">{current.playerB ?? t('table.unknownPlayer')}</span>
            <strong>{points?.[1] ?? 0}</strong>
          </div>
        </>
      ) : (
        <div className="tv-player-row tv-table-idle">
          <span>{table.status === 'out_of_service' ? t('table.outOfService') : t('table.free')}</span>
        </div>
      )}
    </article>
  );
}

type Division = PublicStandings['divisions'][number];
type Group = Division['groups'][number];

/** The group standings at TV scale, composed from the prototype's TV card and the Groups tab's standings columns. */
function TvStandings({ groups }: { groups: Array<{ division: Division; group: Group }> }) {
  const { t } = useTranslation('tv');
  return (
    <section className="tv-standings" aria-label={t('title.standings')}>
      {groups.map(({ division, group }) => (
        <article className="tv-court-card tv-group-card" key={group.id} data-group-id={group.id}>
          <div className="tv-court-top">
            <span>{division.name.toLocaleUpperCase('sk')} {t('separator')} {group.name.toLocaleUpperCase('sk')}</span>
          </div>
          <div role="table" aria-label={t('standings.label', { division: division.name, name: group.name })}>
            <div className="tv-standings-head" role="row">
              <span role="columnheader">{t('standings.player')}</span>
              <span role="columnheader">{t('standings.won')}</span>
              <span role="columnheader">{t('standings.sets')}</span>
              <span role="columnheader">{t('standings.points')}</span>
            </div>
            {group.standings.map((row) => (
              <div className="tv-standings-row" role="row" key={row.playerId}>
                <span className="tv-standings-player" role="cell"><b>{row.position}</b>{row.name}</span>
                <span role="cell">{row.won}</span>
                <span role="cell">{t('standings.setsValue', { won: row.setsFor, lost: row.setsAgainst })}</span>
                <strong role="cell">{row.points}</strong>
              </div>
            ))}
          </div>
        </article>
      ))}
    </section>
  );
}
